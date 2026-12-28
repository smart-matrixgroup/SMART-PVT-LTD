import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  collection, query, where, onSnapshot,
  addDoc, updateDoc, deleteDoc, doc, getDoc, getDocs, setDoc, serverTimestamp, runTransaction,
} from 'firebase/firestore';
import { db, storage, isFirebaseConfigured } from '../../config/firebase';
import { ref as storageRef, uploadBytes } from 'firebase/storage';
import { useAuth } from '../../context/AuthContext';
import { syncFinanceIncome } from '../finance/financeSync';
import { usePrivateUrl, revOf } from '../usePrivateUrl';
import PrivateFileLink from '../components/PrivateFileLink';
import { company, DEFAULT_BANK_DETAILS } from '../../config/company';
import { QUOTATION_TEMPLATE_SEEDS, seedId } from '../data/seedTemplates';
import { toInt, formatLKR, fmtDate, todayISO } from '../money';
import { formatAdminName } from '../utils/adminDisplay';
import {
  ERPPanel, ERPPanelHeader, ERPBadge, ERPBtn,
  ERPModal, ERPInput, ERPSelect, ERPTextarea,
  ERPEmpty, ERPAvatar, C
} from '../components/ERPui';
import {
  Plus, Send, Trash2, Edit2, CheckCircle2, Eye, Copy, Info,
  Printer, CreditCard, Play, AlertTriangle, Receipt as ReceiptIcon, XCircle,
  MessageSquare, Image as ImageIcon, RotateCcw, Download, FileText
} from 'lucide-react';
import QuotationDocStudio from '../components/QuotationDocStudio';
import QuotationLetterheadPreview from '../components/QuotationLetterheadPreview';
import { renderQuotationImageBlob, preloadQuotationTemplate } from '../components/quotationImage';
import { saveQuotationProposalPdf } from '../utils/quotationProposalPdf';

// ── Helpers ───────────────────────────────────────────────────────
const buid = () => `b${Date.now()}_${Math.random().toString(36).slice(2,5)}`;

const toMs = (t) => {
  if (!t) return 0;
  if (typeof t === 'object') {
    if (t.seconds) return t.seconds * 1000;
    if (typeof t.toDate === 'function') return t.toDate().getTime();
  }
  const p = Date.parse(t);
  return Number.isNaN(p) ? 0 : p;
};
const fmtAny = (t) => {
  const ms = toMs(t);
  return ms ? new Date(ms).toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' }) : '—';
};
// Money-history rows need the time too — two payments on one day must be
// distinguishable, and "who changed the balance when" is the audit trail.
const fmtStamp = (t) => {
  const ms = toMs(t);
  return ms
    ? new Date(ms).toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })
    : '—';
};

// Auto-incrementing document numbers via counters/{name} transaction.
// Returns e.g. R-2026-0001. Falls back to a timestamp number so a save
// is never blocked by a counter failure.
async function nextNumber(counterName, prefix) {
  const year = new Date().getFullYear();
  try {
    const counterRef = doc(db, 'counters', counterName);
    const val = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      const next = (snap.exists() ? toInt(snap.data().value) : 0) + 1;
      tx.set(counterRef, { value: next, updatedAt: serverTimestamp() });
      return next;
    });
    return `${prefix}-${year}-${String(val).padStart(4, '0')}`;
  } catch (e) {
    console.error('counter transaction failed', e);
    return `${prefix}-${Date.now()}`;
  }
}

// Service-based Quotation code: SMART/<SERVICE>/<YYYY>/<NNN>
// e.g. SMART/WEB/2026/011 — year rolls over automatically in 2027+.
function serviceCodeOf(text) {
  const s = String(text || '').toLowerCase();
  if (/\b(web|website|web\s*site|portfolio|landing|ecommerce|e-commerce|domain|hosting)\b/.test(s)) return 'WEB';
  if (/\b(mobile|android|ios|flutter|react\s*native|app)\b/.test(s)) return 'APP';
  if (/\b(pos|point\s*of\s*sale)\b/.test(s)) return 'POS';
  if (/\b(erp|crm|software|system|portal|dashboard)\b/.test(s)) return 'ERP';
  if (/\b(marketing|social|smm|ads|campaign|digital)\b/.test(s)) return 'MKT';
  if (/\b(seo|search\s*engine)\b/.test(s)) return 'SEO';
  if (/\b(ui|ux|design|logo|branding|graphic)\b/.test(s)) return 'DSN';
  if (/\b(account|audit|tax|bookkeeping|payroll)\b/.test(s)) return 'ACC';
  if (/\b(ai|bot|chatbot|automation|whatsapp)\b/.test(s)) return 'AI';
  return 'GEN';
}

async function nextQuotationNumber(serviceText, existingQuotes = [], isLive = true) {
  const year = new Date().getFullYear();
  const code = serviceCodeOf(serviceText);
  const existingSeqs = (existingQuotes || [])
    .map(q => {
      const m = String(q?.quotationNo || '').match(/^(?:SMART\/[A-Z]+\/|Q-)(\d{4})[\/-](\d+)$/);
      return m && Number(m[1]) === year ? Number(m[2]) : 0;
    });
  const maxExisting = existingSeqs.length ? Math.max(...existingSeqs) : 0;

  if (!isLive) {
    return `SMART/${code}/${year}/${String(maxExisting + 1).padStart(3, '0')}`;
  }
  try {
    const counterRef = doc(db, 'counters', `quotations_${year}`);
    const val = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      const stored = snap.exists() ? toInt(snap.data().value) : 0;
      const next = Math.max(stored, maxExisting) + 1;
      tx.set(counterRef, { value: next, year, updatedAt: serverTimestamp() });
      return next;
    });
    return `SMART/${code}/${year}/${String(val).padStart(3, '0')}`;
  } catch (e) {
    console.error('quotation counter transaction failed', e);
    return `SMART/${code}/${year}/${String(maxExisting + 1).padStart(3, '0')}`;
  }
}

const PAYMENT_METHODS = ['Cash', 'Bank Transfer', 'Cheque', 'Card', 'Online'];
const FILTERS = ['All', 'Draft', 'Sent', 'Signed', 'Accepted', 'Advance Paid', 'In Progress', 'Completed'];
// Longer display wording for lifecycle statuses (per spec)
const STATUS_LABEL = { 'In Progress': 'In Progress / Balance Due', 'Completed': 'Fully Paid / Completed' };

// Balance = total − paid, UNLESS the admin has pinned it by hand (discount,
// cash paid outside the system, carry-forward, …). The manual value wins until
// the admin clears it; every change is appended to the quotation's moneyLog.
const autoBalanceOf   = (q) => Math.max(0, toInt(q.totalAmount) - toInt(q.paidTotal));
const isManualBalance = (q) => !!(q && q.balanceManual && q.balanceOverride != null && q.balanceOverride !== '');
const balanceOf       = (q) => (isManualBalance(q) ? Math.max(0, toInt(q.balanceOverride)) : autoBalanceOf(q));

// Discount lives ON the quotation but `totalAmount` always stays the amount the
// client actually owes (subtotal − discount). Invoices, receipts, balance and
// the client portal therefore keep working off one number, and the discount is
// still visible for anyone asking "why is the total lower than the items?".
const subtotalOf   = (q) => {
  const items = Array.isArray(q?.items) ? q.items : [];
  if (items.length) return items.reduce((s, i) => s + toInt(i.amount), 0);
  return toInt(q?.totalAmount) + toInt(q?.discountAmount);   // older docs without items
};
const discountOf   = (q) => Math.max(0, toInt(q?.discountAmount));

// Advance: the percentage is only a suggestion. When the admin types the figure
// the client really paid (Rs. 8000 while 35% rounded to 8100) that typed value
// wins, is flagged `advanceManual`, and the percentage stays on the doc so the
// auto figure can always be recalculated.
const autoAdvanceOf     = (q) => Math.round(toInt(q?.totalAmount) * toInt(q?.advancePct) / 100);
const isManualAdvance   = (q) => !!(q && q.advanceManual);
const advanceOf         = (q) => (isManualAdvance(q)
  ? Math.max(0, Math.min(toInt(q?.totalAmount), toInt(q?.advanceAmount)))
  : (toInt(q?.advanceAmount) || autoAdvanceOf(q)));

// Payment kinds — derived from where the payment sits in the money timeline.
// A first payment that clears the whole due is a final payment, not an advance.
const paymentKindOf = (q, amt) => {
  const bal = balanceOf(q);
  if (bal > 0 && toInt(amt) >= bal) return 'Final';
  return toInt(q.paidTotal) <= 0 ? 'Advance' : 'Part';
};
const KIND_LABEL = { Advance:'Advance payment', Part:'Part payment', Final:'Final / balance payment' };

// Linked invoices use SMART/INV/<year>/<NNN> (scans existing invoices so
// legacy INV-YYYY-NNN and new SMART/INV/YYYY/NNN never collide).
async function nextInvoiceNumber() {
  const year = new Date().getFullYear();
  try {
    const snap = await getDocs(collection(db, 'invoices'));
    const nums = snap.docs
      .map(d => String(d.data().invoiceNo || '').match(/^(?:SMART\/)?INV[-\/](\d{4})[-\/](\d+)$/))
      .filter(Boolean)
      .filter(m => Number(m[1]) === year)
      .map(m => Number(m[2]));
    const next = (nums.length ? Math.max(...nums) : 0) + 1;
    return `SMART/INV/${year}/${String(next).padStart(3, '0')}`;
  } catch (e) {
    console.error('invoice number scan failed', e);
    return `SMART/INV/${year}/${Date.now().toString().slice(-3)}`;
  }
}

// Quotation status → linked project status. Keeps the client's project
// (created when the lead was accepted) in step with the quotation pipeline.
const PROJECT_STATUS_FOR = {
  'Sent':         'quotation_sent',
  'Accepted':     'quotation_accepted',
  'Advance Paid': 'advance_paid',
  'In Progress':  'In Progress',
  'Completed':    'Completed',
};

// WhatsApp click-to-chat deep link (no backend API — opens a chat window)
const waLink = (phone, text) =>
  `https://wa.me/${String(phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

// ── Dev-mode sample data (ONLY when Firebase is not configured / dev session) ──
const DEV_CLIENTS = [
  { id:'C001', name:'John Perera',    company:'Perera Holdings' },
  { id:'C002', name:'Sarah Fernando', company:'Mehala Restaurant' },
  { id:'C003', name:'Kumar Arasan',   company:'KA Retail' },
  { id:'C004', name:'Priya Nair',     company:'PN Accounting' },
  { id:'C005', name:'Dilan Perera',   company:'DP Constructions' },
];
const DEV_QUOTES = [
  {
    id:'QT001', quotationNo:'Q-2026-0001', clientId:'C001', clientName:'John Perera', clientCompany:'Perera Holdings',
    service:'Website Development', projectTitle:'Corporate Website Redesign',
    description:'Complete redesign of the corporate website with modern UI and SEO.',
    scope:'UI/UX design\nDevelopment\nSEO & deployment',
    items:[
      {id:'b1',label:'Design & UI/UX',   amount:25000},
      {id:'b2',label:'Development',      amount:45000},
      {id:'b3',label:'SEO & Deployment', amount:15000},
    ],
    totalAmount:85000, advancePct:35, advanceAmount:30000,
    paidTotal:30000, paymentsCount:1, status:'Advance Paid',
    validUntil:'2026-11-15',
    notes:'Includes 3 months free support after launch.',
    terms:'50% advance, 50% on delivery.',
    paymentTerms:'50% advance, 50% on delivery.',
    createdAt:'Oct 1, 2026',
    moneyLog:[
      { at:'2026-10-02T10:30:00.000Z', by:'Admin', kind:'payment',
        text:'Advance payment of LKR 30,000 recorded — R-2026-0001 · balance LKR 85,000 → LKR 55,000' },
    ],
  },
  {
    id:'QT002', quotationNo:'Q-2026-0002', clientId:'C002', clientName:'Sarah Fernando', clientCompany:'Mehala Restaurant',
    service:'ERP & POS System', projectTitle:'Restaurant POS System',
    description:'POS with table management, inventory and reporting.',
    scope:'POS module\nTable management\nInventory & reports\nTraining',
    items:[
      {id:'b1',label:'POS Module',          amount:50000},
      {id:'b2',label:'Table Management',    amount:30000},
      {id:'b3',label:'Inventory & Reports', amount:25000},
      {id:'b4',label:'Training & Setup',    amount:15000},
    ],
    totalAmount:120000, advancePct:42, advanceAmount:50000,
    paidTotal:0, paymentsCount:0, status:'Sent',
    validUntil:'2026-11-30',
    notes:'Includes 6 months warranty support.',
    terms:'Milestone-based billing.',
    paymentTerms:'Milestone-based billing.',
    createdAt:'Oct 3, 2026',
  },
  {
    id:'QT003', quotationNo:'Q-2026-0003', clientId:'C003', clientName:'Kumar Arasan', clientCompany:'KA Retail',
    service:'Mobile App Development', projectTitle:'Mobile App Development',
    description:'Android & iOS app with testing and deployment.',
    scope:'Architecture & design\nDevelopment\nTesting & deployment',
    items:[
      {id:'b1',label:'Architecture & Design',    amount:40000},
      {id:'b2',label:'Android & iOS Development',amount:90000},
      {id:'b3',label:'Testing & Deployment',     amount:20000},
    ],
    totalAmount:150000, advancePct:33, advanceAmount:50000,
    paidTotal:0, paymentsCount:0, status:'Draft',
    validUntil:'2026-12-15',
    notes:'', terms:'', paymentTerms:'',
    createdAt:'Oct 5, 2026',
  },
];
const DEV_PAYMENTS = [
  { id:'pay1', quotationId:'QT001', quotationNo:'Q-2026-0001',
    clientId:'C001', clientName:'John Perera', clientCompany:'Perera Holdings',
    amount:30000, date:'2026-10-02', method:'Bank Transfer', reference:'FT-88213',
    notes:'Advance payment (35%)', receiptNo:'R-2026-0001', createdAt:'Oct 2, 2026',
    kind:'Advance', recordedBy:'Admin', balanceBefore:85000, balanceAfter:55000, invoiceNo:'INV-2026-003' },
];

const EMPTY_FORM = {
  clientId:'', projectTitle:'', service:'', templateId:'',
  tagline:'', seoDeliverables:[], seoNote:'',
  description:'', scope:'',
  items:[{ id:buid(), label:'', amount:'' }],
  customFields:[],
  // Pricing / payment rows the Image Studio laid out for this quotation
  quoteRows:null,
  // Screenshots shown inside the laptop / phone mockups on the letterhead
  laptopShot:'', phoneShot:'',
  // Zoom / position of those screenshots inside the mockup screens
  shotFit:null,
  // Text typed directly on the letterhead in the Image Studio (subject,
  // intro, service details, features, domain notes, terms …) — kept so the
  // next open shows the same letterhead instead of the defaults.
  letterhead:null,
  // Optional discount — 'none' | 'amount' | 'percent'
  discountMode:'none', discountValue:'',
  // Percentage is the suggestion; advanceAmount is what is actually stored
  // (and what the admin typed, when advanceManual is on).
  advancePct:30, advanceAmount:'', advanceManual:false,
  validUntil:'', terms:'', paymentTerms:'', notes:'',
};
const EMPTY_PAY = { amount:'', date:'', method:'Bank Transfer', reference:'', notes:'' };

// Saved letterhead card. The quotation doc stores only the Storage PATH; the
// bytes are pulled through the SDK (so storage.rules decide who sees them) and
// shown from an in-memory blob URL. A shareable ?token= link never exists.
function SavedLetterheadCard({ info, onEdit }) {
  // `retry` bumps the revision so a failed read can be attempted again without
  // reloading the page — "photo save aana apram pakkave mudiyala" was a card
  // that stayed empty forever after one failed fetch.
  const [retry, setRetry] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);
  // Dev sessions keep the image in memory (blobUrl) — there is no Storage.
  const hasBlob = !!info?.blobUrl;
  const { url: privateUrl, busy, err } = usePrivateUrl(
    hasBlob ? null : info?.path, !hasBlob && !!info?.path, `${revOf(info?.savedAt)}|${retry}`);
  const url = info?.blobUrl || privateUrl;
  const download = () => {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(info?.path || 'quotation').split('/').slice(-2, -1)[0] || 'letterhead'}.jpg`;
    a.click();
  };

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:7, padding:9, borderRadius:10,
      background:'rgba(24,199,122,0.07)', border:'1px solid rgba(24,199,122,0.25)' }}>
      <div style={{ display:'flex', alignItems:'center', gap:10 }}>
        {url
          ? <img src={url} alt="Saved quotation letterhead"
              style={{ width:44, height:62, objectFit:'cover', objectPosition:'top', borderRadius:6,
                border:`1px solid ${C.border}`, background:'#fff' }} />
          : <div style={{ width:44, height:62, borderRadius:6, display:'flex', alignItems:'center',
              justifyContent:'center', border:`1px solid ${C.border}`, background:'rgba(10,24,56,0.6)',
              color:C.muted, fontSize:9, fontWeight:700 }}>{busy ? '…' : '—'}</div>}
        <div style={{ flex:1, minWidth:120 }}>
          <div style={{ fontSize:11, fontWeight:700, color:C.green }}>
            {info?.edited ? 'Edited letterhead saved' : 'Letterhead image saved'}
          </div>
          <div style={{ fontSize:10, color:err ? C.red : C.muted }}>
            {err ? `${err} The file is still on the quotation — try again.`
              : busy ? 'Opening the saved image…'
              : info?.edited
                ? 'This edited copy is what gets sent to the client.'
                : 'Ready to view, download or edit again.'}
          </div>
        </div>
        <div style={{ display:'flex', gap:5, flexShrink:0, flexWrap:'wrap', justifyContent:'flex-end' }}>
          {url && onEdit && (
            <button type="button" onClick={onEdit}
              style={{ display:'flex', alignItems:'center', gap:5, padding:'6px 10px', cursor:'pointer',
                borderRadius:7, background:'rgba(0,102,255,0.16)', border:'1px solid rgba(0,102,255,0.45)',
                color:'#8CC2FF', fontWeight:700, fontSize:11 }}>
              <Edit2 size={11}/> Edit
            </button>
          )}
          {url && (
            <a href={url} target="_blank" rel="noopener noreferrer"
              style={{ display:'flex', alignItems:'center', gap:5, textDecoration:'none', padding:'6px 10px',
                borderRadius:7, background:'rgba(24,199,122,0.15)', border:'1px solid rgba(24,199,122,0.35)',
                color:C.green, fontWeight:700, fontSize:11 }}>
              <ImageIcon size={11}/> Open
            </a>
          )}
          {url && (
            <button type="button" onClick={download}
              style={{ display:'flex', alignItems:'center', gap:5, padding:'6px 10px', cursor:'pointer',
                borderRadius:7, background:'rgba(24,199,122,0.15)', border:'1px solid rgba(24,199,122,0.35)',
                color:C.green, fontWeight:700, fontSize:11 }}>
              <Download size={11}/> Save
            </button>
          )}
          {!url && !busy && (
            <button type="button" onClick={() => setRetry(n => n + 1)}
              style={{ display:'flex', alignItems:'center', gap:5, padding:'6px 10px', cursor:'pointer',
                borderRadius:7, background:'rgba(0,102,255,0.14)', border:'1px solid rgba(0,102,255,0.45)',
                color:'#8CC2FF', fontWeight:700, fontSize:11 }}>
              Retry
            </button>
          )}
        </div>
      </div>
      {url && (
        <button type="button" onClick={() => setZoomOpen(true)}
          title="Open the saved image"
          style={{ padding:0, border:'none', background:'none', cursor:'zoom-in', display:'block' }}>
          <img src={url} alt="Saved quotation letterhead preview"
            style={{ width:'100%', maxHeight:190, objectFit:'cover', objectPosition:'top', borderRadius:8,
              border:`1px solid ${C.border}`, background:'#fff' }} />
        </button>
      )}

      {zoomOpen && url && (
        <div onClick={() => setZoomOpen(false)}
          style={{ position:'fixed', inset:0, zIndex:4000, background:'rgba(3,9,22,0.9)',
            display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
          <img src={url} alt="Saved quotation letterhead — full size"
            style={{ maxWidth:'94vw', maxHeight:'92vh', borderRadius:8, background:'#fff',
              boxShadow:'0 24px 70px rgba(0,0,0,0.55)' }} />
          <button type="button" onClick={() => setZoomOpen(false)}
            style={{ position:'absolute', top:16, right:18, width:34, height:34, borderRadius:10,
              border:`1px solid ${C.border}`, background:'rgba(10,24,56,0.9)', color:C.text,
              fontSize:16, cursor:'pointer' }}>✕</button>
        </div>
      )}
    </div>
  );
}

export default function ERPQuotations() {
  const { isDevSession, profile, currentUser } = useAuth();
  const live = isFirebaseConfigured && !isDevSession;
  const adminName = formatAdminName(profile?.name || currentUser?.displayName || profile?.email || currentUser?.email);
  const adminEmail = profile?.email || currentUser?.email || '';
  const navigate = useNavigate();

  const [quotes,     setQuotes]     = useState(live ? [] : DEV_QUOTES);
  const [clients,    setClients]    = useState(live ? [] : DEV_CLIENTS);
  const [templates,  setTemplates]  = useState(live ? [] : QUOTATION_TEMPLATE_SEEDS.map(t => ({ id: seedId(t.serviceCode), ...t })));
  const [payments,   setPayments]   = useState([]);
  const [devPayments,setDevPayments]= useState(live ? [] : DEV_PAYMENTS);
  const [proofs,     setProofs]     = useState([]);     // advance-payment receipt photos from client
  const [pendingProofs, setPendingProofs] = useState([]); // all unreviewed bank slips across quotations

  const [filter,     setFilter]     = useState('All');
  const [view,       setView]       = useState('list');   // 'list' | 'form'
  const [editId,     setEditId]     = useState(null);
  const [form,       setForm]       = useState(EMPTY_FORM);
  const [formError,  setFormError]  = useState('');
  const [selected,   setSelected]   = useState(null);     // quotation id
  const [saving,     setSaving]     = useState(false);
  const [loadError,  setLoadError]  = useState('');
  const [loaded,     setLoaded]     = useState(!live);

  // Payment modal
  const [payOpen,  setPayOpen]  = useState(false);
  const [payForm,  setPayForm]  = useState(EMPTY_PAY);
  const [payError, setPayError] = useState('');
  const [payBusy,  setPayBusy]  = useState(false);

  // Manual balance override (admin sets what is still owed by hand)
  const [balOpen,   setBalOpen]   = useState(false);
  const [balValue,  setBalValue]  = useState('');
  const [balReason, setBalReason] = useState('');
  const [balError,  setBalError]  = useState('');
  const [balBusy,   setBalBusy]   = useState(false);
  const [logOpen,   setLogOpen]   = useState(true);

  // Auto quotation image — bank details feed the letterhead, and the
  // template is preloaded so "Save & Send" can paint instantly.
  const [bankDetails, setBankDetails] = useState(DEFAULT_BANK_DETAILS);
  const [toast, setToast] = useState('');

  // Quotation → shareable image / PDF studio
  const [studioOpen, setStudioOpen] = useState(false);
  const [previewTab, setPreviewTab] = useState('proposal'); // 'proposal' | 'letterhead'
  // /erp/quotations?docdemo=1 → open the studio with a sample quotation so
  // the document design can be previewed (read-only, writes nothing).
  const [searchParams] = useSearchParams();
  const [demoQuote, setDemoQuote] = useState(null);
  useEffect(() => {
    if (searchParams.get('docdemo') === '1') {
      setDemoQuote(DEV_QUOTES[0]);
      setStudioOpen(true);
    }
  }, [searchParams]);

  // Warm the letterhead + bank details once per page visit
  useEffect(() => {
    preloadQuotationTemplate();
    if (!live) return;
    let alive = true;
    getDoc(doc(db, 'settings', 'bankDetails'))
      .then(snap => {
        if (!alive || !snap.exists()) return;
        const b = snap.data();
        if (b?.accountNumber === '81836597') {
          const next = {
            ...DEFAULT_BANK_DETAILS,
            payRows: [
              { label: 'Bank Name', value: DEFAULT_BANK_DETAILS.bankName },
              { label: 'Branch', value: DEFAULT_BANK_DETAILS.branch },
              { label: 'Account No.', value: DEFAULT_BANK_DETAILS.accountNumber },
              { label: 'Account Name', value: DEFAULT_BANK_DETAILS.accountName },
            ],
          };
          setDoc(doc(db, 'settings', 'bankDetails'), next, { merge: true }).catch(() => {});
          try { window.localStorage.removeItem('smart.payRows.v1'); } catch {}
          setBankDetails(DEFAULT_BANK_DETAILS);
          return;
        }
        if (b?.bankName || b?.accountNumber) setBankDetails(b);
      })
      .catch(() => { /* bank section is optional */ });
    return () => { alive = false; };
  }, [live]);

  // Lightweight toast for the auto-send result
  const showToast = (t) => {
    setToast(t);
    setTimeout(() => setToast(''), 4200);
  };

  // Receipt modal
  const [receipt,  setReceipt]  = useState(null);

  // Delete confirmation — {row, blocked}
  const [delConfirm, setDelConfirm] = useState(null);

  // ── Listeners (live mode) ────────────────────────────────────────
  useEffect(() => {
    if (!live) { setLoaded(true); return; }
    const unis = [];
    // NOTE: no orderBy — docs missing createdAt would be dropped; sort client-side
    unis.push(onSnapshot(collection(db, 'quotations'), snap => {
      setQuotes(snap.docs.map(d => ({ id:d.id, ...d.data() }))
        .sort((a,b) => toMs(b.createdAt) - toMs(a.createdAt)));
      setLoaded(true);
    }, e => { console.error(e); setLoadError('Could not load quotations.'); setLoaded(true); }));

    unis.push(onSnapshot(collection(db, 'clients'), snap => {
      setClients(snap.docs.map(d => ({ id:d.id, ...d.data() }))
        .sort((a,b) => (a.name||'').localeCompare(b.name||'')));
    }, e => { console.error(e); setLoadError('Could not load clients.'); }));

    unis.push(onSnapshot(collection(db, 'quotationTemplates'), async snap => {
      const rows = snap.docs.map(d => ({ id:d.id, ...d.data() }));
      let delIds = new Set();
      let delCodes = new Set();
      try {
        const prefSnap = await getDoc(doc(db, 'settings', 'templateSeeds'));
        if (prefSnap.exists()) {
          const prefs = prefSnap.data() || {};
          delIds = new Set(prefs.deletedQuotationIds || []);
          delCodes = new Set(prefs.deletedQuotationCodes || []);
        }
      } catch { /* ignore */ }
      const haveCodes = new Set(rows.map(r => r.serviceCode).filter(Boolean));
      const missingSeeds = QUOTATION_TEMPLATE_SEEDS
        .filter(t => !haveCodes.has(t.serviceCode) && !delCodes.has(t.serviceCode) && !delIds.has(seedId(t.serviceCode)))
        .map(t => ({ id: seedId(t.serviceCode), ...t }));
      setTemplates([...rows, ...missingSeeds]);
    }, e => { console.error(e); setLoadError('Could not load quotation templates.'); }));

    return () => unis.forEach(u => u());
  }, [live]);

  // ── Payments for the selected quotation ─────────────────────────
  useEffect(() => {
    if (!selected) { setPayments([]); return; }
    if (!live) {
      setPayments(devPayments
        .filter(p => p.quotationId === selected)
        .sort((a,b) => toMs(b.createdAt) - toMs(a.createdAt)));
      return;
    }
    const q = query(collection(db, 'payments'), where('quotationId', '==', selected));
    return onSnapshot(q, snap => {
      setPayments(snap.docs.map(d => ({ id:d.id, ...d.data() }))
        .sort((a,b) => toMs(b.createdAt) - toMs(a.createdAt)));
    }, e => { console.error(e); });
  }, [selected, live, devPayments]);

  // ── Payment receipt proofs uploaded by the client ───────────────
  useEffect(() => {
    if (!selected) { setProofs([]); return; }
    if (!live) { setProofs([]); return; }
    const q = query(collection(db, 'paymentProofs'), where('quotationId', '==', selected));
    return onSnapshot(q, snap => {
      setProofs(snap.docs.map(d => ({ id:d.id, ...d.data() }))
        .sort((a,b) => toMs(b.createdAt) - toMs(a.createdAt)));
    }, e => { console.error('paymentProofs listener error', e); });
  }, [selected, live]);

  // ── All pending bank slips awaiting Admin approval ──────────────
  useEffect(() => {
    if (!live) { setPendingProofs([]); return; }
    const q = query(collection(db, 'paymentProofs'), where('status', '==', 'New'));
    return onSnapshot(q, snap => {
      setPendingProofs(snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)));
    }, e => { console.error('pendingProofs listener error', e); });
  }, [live]);

  // ── Derived ──────────────────────────────────────────────────────
  const filtered = filter === 'All'
    ? quotes
    : filter === 'Signed'
      ? quotes.filter(q => !!q.clientSignatureDataUrl)
      : quotes.filter(q => q.status === filter);
  const counts   = Object.fromEntries(FILTERS.map(f =>
    [f, f === 'All' ? quotes.length : f === 'Signed' ? quotes.filter(q => !!q.clientSignatureDataUrl).length : quotes.filter(q => q.status === f).length]));
  const signedQuotes = quotes.filter(q => !!q.clientSignatureDataUrl && q.status === 'Accepted');

  const sel        = quotes.find(q => q.id === selected) || null;
  // Latest copy of the open quotation for timers that fire after this render.
  const selRef     = useRef(null);
  useEffect(() => { selRef.current = sel; }, [sel]);
  const selBalance = sel ? balanceOf(sel) : 0;
  const selPaid    = sel ? toInt(sel.paidTotal) : 0;
  const selClient  = sel ? clients.find(c => c.id === sel.clientId) : null;
  const receiptClient = receipt ? clients.find(c => c.id === receipt.clientId) : null;

  // WhatsApp message — quotation ready (opens a chat with the client)
  const quotationWhatsApp = () => {
    if (!sel) return '';
    const lines = (sel.items || [])
      .map(it => `• ${it.label} — LKR ${toInt(it.amount).toLocaleString('en-US')}`).join('\n');
    return `Hi ${sel.clientName || 'there'}! 👋

Your quotation ${sel.quotationNo || ''} for "${sel.projectTitle}" is ready:

${lines}

💰 Total: ${formatLKR(sel.totalAmount)}${discountOf(sel) > 0 ? ` (after ${formatLKR(discountOf(sel))} discount)` : ''}
📌 Advance ${isManualAdvance(sel) ? '' : `(${toInt(sel.advancePct)}%) `}: ${formatLKR(advanceOf(sel))}

${sel.renderImage?.path ? '🖼 Your quotation letterhead is attached inside your client portal (open the link below — it is private to you).\n' : ''}🔗 View & accept in your client portal: ${window.location.origin}/client-login

— ${company.fullName} Team`;
  };

  // WhatsApp message — payment receipt sent to the client
  const receiptWhatsApp = () => {
    if (!receipt) return '';
    return `Hi ${receipt.clientName || 'there'}! 👋

We've received your payment — thank you! 🙏

🧾 Receipt: ${receipt.receiptNo}
📄 Quotation: ${receipt.quotationNo || '—'}
💰 Amount: ${formatLKR(receipt.amount)}
💳 Method: ${receipt.method}${receipt.reference ? ` · Ref: ${receipt.reference}` : ''}

🔗 Portal: ${window.location.origin}/client-login

— ${company.fullName} Team`;
  };

  const clientSel  = clients.find(c => c.id === form.clientId);
  const services   = [...new Set(templates.map(t => t.serviceName).filter(Boolean))];
  const tplOptions = templates.filter(t => t.serviceName === form.service);
  const tplSel     = templates.find(t => t.id === form.templateId);

  const subtotal       = form.items.reduce((s,i) => s + toInt(i.amount), 0);
  const discountRaw    = Math.max(0, toInt(form.discountValue));
  const discountAmount = form.discountMode === 'percent'
    ? Math.min(subtotal, Math.round(subtotal * Math.min(100, discountRaw) / 100))
    : form.discountMode === 'amount' ? Math.min(subtotal, discountRaw) : 0;
  const total          = Math.max(0, subtotal - discountAmount);
  const autoAdvance    = Math.round(total * toInt(form.advancePct) / 100);
  // Typed amount wins; an empty box falls back to the percentage.
  const advancePreview = form.advanceManual && String(form.advanceAmount).trim() !== ''
    ? Math.min(total, Math.max(0, toInt(form.advanceAmount)))
    : autoAdvance;

  // Unsaved form data shaped like a quotation doc, so the letterhead preview
  // and the Image Studio work before the quotation is saved.
  const editingQuote = editId ? quotes.find(q => q.id === editId) : null;
  const formPreview = {
    id: `form-${editId || 'new'}`,
    quotationNo: editingQuote?.quotationNo || '',
    clientName: clientSel?.name || '',
    clientCompany: clientSel?.company || '',
    projectTitle: form.projectTitle || '',
    service: form.service || '',
    tagline: form.tagline || '',
    seoDeliverables: Array.isArray(form.seoDeliverables) ? form.seoDeliverables : [],
    seoNote: form.seoNote || '',
    description: form.description || '',
    scope: form.scope || '',
    items: form.items.filter(i => i.label.trim() && toInt(i.amount) > 0)
      .map(i => ({
        label: i.label,
        ...(i.sub ? { sub: i.sub } : {}),
        ...(toInt(i.standardAmount) > 0 ? { standardAmount: toInt(i.standardAmount) } : {}),
        amount: toInt(i.amount),
      })),
    totalAmount: total,
    subtotal,
    discountAmount,
    discountMode: form.discountMode,
    discountValue: discountRaw,
    advanceAmount: advancePreview,
    advanceManual: !!form.advanceManual,
    advancePct: toInt(form.advancePct),
    validUntil: form.validUntil || '',
    createdAt: todayISO(),
    status: 'Draft',
    laptopShot: form.laptopShot || '',
    phoneShot: form.phoneShot || '',
    shotFit: form.shotFit || null,
    letterhead: form.letterhead || null,
    quoteRows: form.quoteRows || null,
    customFields: form.customFields.filter(f => String(f.label || '').trim())
      .map(f => ({ label:String(f.label).trim(), value:String(f.value || '').trim() })),
    renderImage: editingQuote?.renderImage || null,
  };

  // ── Form open / close ────────────────────────────────────────────
  const openCreate = () => {
    setEditId(null); setForm(EMPTY_FORM); setFormError('');
    setView('form'); setSelected(null);
  };

  const openEdit = (q) => {
    setEditId(q.id);
    setForm({
      clientId:    q.clientId || '',
      projectTitle:q.projectTitle || '',
      service:     q.service || '',
      templateId:  q.templateId || '',
      tagline:     q.tagline || '',
      seoDeliverables: Array.isArray(q.seoDeliverables) ? q.seoDeliverables : [],
      seoNote:     q.seoNote || '',
      description: q.description || '',
      scope:       q.scope || '',
      items:       (q.items || []).map(b => ({
        id: b.id || buid(),
        label: b.label,
        sub: b.sub || '',
        standardAmount: toInt(b.standardAmount) ? String(toInt(b.standardAmount)) : '',
        amount: String(toInt(b.amount)),
      })),
      customFields:(q.customFields || []).map(f => ({ id:f.id || buid(), label:f.label || '', value:f.value || '' })),
      quoteRows:   q.quoteRows || null,
      discountMode: q.discountMode || (discountOf(q) > 0 ? 'amount' : 'none'),
      discountValue: discountOf(q) > 0
        ? String(q.discountMode === 'percent' && q.discountValue != null ? toInt(q.discountValue) : discountOf(q))
        : '',
      // A stored advance that is not the percentage figure was set by hand
      // (that is how 8000 vs 8100 happens) — open it as manual so the edit
      // does not silently snap it back to the rounded percentage.
      advancePct:  toInt(q.advancePct) || 30,
      advanceAmount: toInt(q.advanceAmount) ? String(toInt(q.advanceAmount)) : '',
      advanceManual: !!q.advanceManual
        || (toInt(q.advanceAmount) > 0 && toInt(q.advanceAmount) !== Math.round(toInt(q.totalAmount) * (toInt(q.advancePct) || 30) / 100)),
      validUntil:  q.validUntil || '',
      terms:       q.terms || '',
      paymentTerms:q.paymentTerms || '',
      notes:       q.notes || '',
      laptopShot:  q.laptopShot || '',
      phoneShot:   q.phoneShot || '',
      shotFit:     q.shotFit || null,
      letterhead:  q.letterhead || null,
    });
    setFormError('');
    setView('form');
    setSelected(null);
  };

  const closeForm = () => { setView('list'); setEditId(null); setForm(EMPTY_FORM); setFormError(''); };

  // Edits made inside the Image Studio (laptop / phone screenshots, pricing
  // rows, payment rows). In the form they live in form state and are saved with
  // the quotation; for a saved quotation they are written straight to Firestore
  // AND the stored letterhead is re-painted — see queueImageRefresh below.
  const handleStudioChange = (patch) => {
    if (view === 'form') { setForm(p => ({ ...p, ...patch })); return; }
    if (!sel) return;
    const patched = { ...sel, ...patch };
    setQuotes(rows => rows.map(q => q.id === sel.id ? { ...q, ...patch } : q));
    if (!live) return;                       // local demo: nothing to persist
    updateDoc(doc(db, 'quotations', sel.id), { ...patch, updatedAt: serverTimestamp() })
      .then(() => queueImageRefresh(patched, sel.id))
      .catch(e => {
        // A silent console error is how "it did not save" starts: the studio
        // still shows the edit, so the only clue the client gets must be this.
        console.error('quotation studio edit save failed', e);
        showToast('Could not save that edit to the quotation — check the connection and try again.');
      });
  };


  // Save the rendered letterhead image onto the quotation (Storage PATH only),
  // so it stays available after the studio is closed — view / download later.
  //
  // The folder is keyed by the client's own uid (quotation-renders/{clientId}/
  // {quotationId}/…) because that is what lets storage.rules hand the file back
  // to exactly that one client. No getDownloadURL() anywhere: a tokenised public
  // URL survives forwarding, screenshots and chat history, and would expose one
  // client's quotation to anyone the link reaches.
  const renderPath = (id, clientId) => `quotation-renders/${clientId || 'unassigned'}/${id}/letterhead.jpg`;

  // `edited: true` = saved from the Image Studio (manually touched), so the
  // auto-renderer must not repaint over it and Send must deliver this copy.
  const saveQuoteImage = async (id, blob, { edited = false, clientId = '' } = {}) => {
    // Local demo session: keep the picture in memory so a saved draft can
    // still be opened, viewed and edited — nothing leaves this tab.
    if (!live) {
      const blobUrl = URL.createObjectURL(blob);
      const local = { blobUrl, edited, savedAt: Date.now() };
      setQuotes(rows => rows.map(q => q.id === id ? { ...q, renderImage: local } : q));
      return blobUrl;
    }
    const path = renderPath(id, clientId);
    const r = storageRef(storage, path);
    // Same path is overwritten on every save — nothing is cached client-side
    // beyond this tab, but keep the object itself revalidating.
    await uploadBytes(r, blob, { contentType: 'image/jpeg', cacheControl: 'no-cache' });
    await updateDoc(doc(db, 'quotations', id), {
      renderImage: { path, savedAt: serverTimestamp(), edited },
      updatedAt: serverTimestamp(),
    });
    // Local copy carries its own savedAt so the on-screen letterhead refreshes
    // the moment the upload lands (the path never changes, so nothing else
    // would tell the viewer the bytes behind it are new).
    const local = { path, edited, savedAt: Date.now() };
    setQuotes(rows => rows.map(q => q.id === id ? { ...q, renderImage: local } : q));
    return path;
  };

  const handleSaveRender = async (blob) => {
    const targetId = (view === 'form' ? editId : sel?.id) || null;
    if (!targetId) throw new Error('Save the quotation first, then save its image.');
    // This IS the repaint — drop any queued automatic one so it cannot upload a
    // second copy over the picture the owner just approved.
    if (imgTimer.current) { clearTimeout(imgTimer.current); imgTimer.current = null; }
    await saveQuoteImage(targetId, blob, { edited: true, clientId: sel?.clientId || form?.clientId || '' });
    showToast('Edited image saved — this is the copy the client will receive.');
  };

  // ── Automatic quotation image ───────────────────────────────────
  // Every save paints the quotation onto the letterhead with the saved
  // data, uploads it, and stores the Storage PATH on the doc. Sending
  // updates the status — the image rides along in the client's own portal,
  // no WhatsApp hop needed.
  // Paint + upload the letterhead image. The client portal listens to the
  // quotation doc, so the moment renderImage lands it is visible there.
  const saveQuoteImageNow = async (q, id, opts = {}) => {
    const blob = await renderQuotationImageBlob(q, bankDetails);
    await saveQuoteImage(id, blob, { clientId: q?.clientId || '', ...opts });
  };

  const autoQuoteImage = async (q, id, sendNow) => {
    if (!id || !q) return;
    try {
      await saveQuoteImageNow(q, id);
      showToast(sendNow
        ? 'Quotation image saved & sent to the client portal.'
        : 'Quotation image saved automatically.');
    } catch (e) {
      console.error('automatic quotation image failed', e);
      showToast('Quotation saved, but its image could not be built.');
    }
  };

  // ── Re-paint the stored letterhead after a studio edit ────────────
  // The picture the client portal, the preview and "Send" all show is the
  // STORED bytes, not a live render. So an edit that only updates the document
  // leaves the old picture everywhere — which is exactly what "oru vali
  // ellama eruku" (the same image every time) looked like from the owner's
  // side. Every studio change queues a repaint; debounced so typing one row
  // does not upload a new copy per keystroke.
  const imgTimer = useRef(null);
  const queueImageRefresh = (q, id) => {
    if (!live || !id || view === 'form') return;   // the form paints on save
    if (imgTimer.current) clearTimeout(imgTimer.current);
    imgTimer.current = setTimeout(() => {
      imgTimer.current = null;
      const target = selRef.current && selRef.current.id === id ? selRef.current : q;
      // Keep the owner's "edited in studio" flag — a repaint must not quietly
      // downgrade the copy that Send is supposed to deliver.
      saveQuoteImageNow(target, id, { edited: !!target?.renderImage?.edited })
        .catch(e => {
          console.error('letterhead repaint failed', e);
          showToast('The edit saved, but the quotation image could not be rebuilt.');
        });
    }, 1400);
  };
  useEffect(() => () => { if (imgTimer.current) clearTimeout(imgTimer.current); }, []);

  // ── Template copy-on-create ──────────────────────────────────────
  const applyTemplate = (tpl) => {
    let items;
    if (Array.isArray(tpl.items) && tpl.items.length) {
      items = tpl.items.map(it => ({
        id: buid(),
        label: it.label || '',
        sub: it.sub || '',
        standardAmount: toInt(it.standardAmount) ? String(toInt(it.standardAmount)) : '',
        amount: toInt(it.amount) ? String(toInt(it.amount)) : '',
      }));
    } else {
      items = [{ id:buid(), label:`Professional Fee — ${tpl.serviceName}`,
        amount: toInt(tpl.professionalFee) ? String(toInt(tpl.professionalFee)) : '' }];
      if (toInt(tpl.otherCharges) > 0) {
        items.push({ id:buid(), label:'Other Charges', amount:String(toInt(tpl.otherCharges)) });
      }
    }
    setForm(p => ({
      ...p,
      templateId:   tpl.id,
      tagline:      tpl.tagline      || '',
      seoDeliverables: Array.isArray(tpl.seoDeliverables) ? tpl.seoDeliverables : [],
      seoNote:      tpl.seoNote      || '',
      description:  tpl.description  || '',
      scope:        tpl.scope        || '',
      terms:        tpl.terms        || '',
      paymentTerms: tpl.paymentTerms || '',
      ...(toInt(tpl.advanceAmount) > 0 ? { advanceAmount: String(toInt(tpl.advanceAmount)), advanceManual: true } : {}),
      items,
      // Copy-on-create: snapshot the template's custom fields with fresh ids,
      // so later template edits never change this quotation.
      customFields: (tpl.customFields || []).map(f => ({ id:buid(), label:f.label || '', value:f.value || '' })),
    }));
  };

  const onTemplateChange = (val) => {
    if (!val) {
      setForm(p => ({ ...p, templateId:'', tagline:'', seoDeliverables:[], seoNote:'', description:'', scope:'', terms:'', paymentTerms:'',
        items:[{ id:buid(), label:'', amount:'' }], customFields:[] }));
      return;
    }
    const tpl = templates.find(t => t.id === val);
    if (tpl) applyTemplate(tpl);
  };

  // ── Line item helpers ────────────────────────────────────────────
  const addItem    = () => setForm(p => ({ ...p, items:[...p.items, { id:buid(), label:'', amount:'' }] }));
  const removeItem = (id) => setForm(p => ({ ...p, items:p.items.filter(i => i.id !== id) }));
  const setItem    = (id, key, val) => setForm(p => ({ ...p, items:p.items.map(i => i.id === id ? { ...i, [key]:val } : i) }));

  // ── Custom field helpers (add / remove / edit extra boxes) ───────
  const addField    = () => setForm(p => ({ ...p, customFields:[...p.customFields, { id:buid(), label:'', value:'' }] }));
  const removeField = (id) => setForm(p => ({ ...p, customFields:p.customFields.filter(f => f.id !== id) }));
  const setField    = (id, key, val) => setForm(p => ({ ...p, customFields:p.customFields.map(f => f.id === id ? { ...f, [key]:val } : f) }));

  // ── Linked project helpers (lead accept → client account → project) ──
  const findLinkedProject = async (clientId, projectTitle) => {
    if (!live || !clientId) return null;
    try {
      const snap = await getDocs(query(collection(db, 'projects'), where('clientId', '==', clientId)));
      const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const t = String(projectTitle || '').trim().toLowerCase();
      const byTitle = t ? rows.find(p =>
        String(p.title || '').trim().toLowerCase() === t ||
        String(p.serviceType || '').trim().toLowerCase() === t) : null;
      const open = rows.filter(p => ['requirements_pending', 'quotation_sent'].includes(p.status))
        .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
      return byTitle || open[0] || null;
    } catch (e) { console.error('project lookup failed', e); return null; }
  };

  // Keeps the linked project's status in step with the quotation pipeline.
  // Also backfills projectId on the quotation so the client portal can use it.
  const syncProjectStatus = async (q, newStatus) => {
    const projStatus = PROJECT_STATUS_FOR[newStatus];
    if (!live || !projStatus || !q?.clientId) return;
    try {
      let pid = q.projectId || null;
      if (!pid) {
        const proj = await findLinkedProject(q.clientId, q.projectTitle);
        pid = proj?.id || null;
        if (pid) {
          try { await updateDoc(doc(db, 'quotations', q.id), { projectId: pid }); }
          catch (e) { console.error(e); }
        }
      }
      if (pid) await updateDoc(doc(db, 'projects', pid), { status: projStatus, updatedAt: serverTimestamp() });
    } catch (e) { console.error('project status sync failed', e); }
  };

  // Image first, then flip to Sent. The portal only lists non-Draft
  // quotations, so the client always opens a copy that already carries
  // its letterhead image — no WhatsApp step involved.
  // If an image is already saved (auto or edited in the studio), that exact
  // copy is what gets sent — an edited image is never repainted over. An
  // automatic one is always re-painted first, because the numbers on the
  // quotation may have moved on since it was last drawn.
  const sendQuoteWithImage = async (q, id, { forceRepaint = false } = {}) => {
    let imageOk = false;
    const inList = quotes.find(r => r.id === id)?.renderImage || null;
    const stored = q?.renderImage || inList || null;
    const ownerPicture = !!(stored?.path && stored?.edited) && !forceRepaint;
    if (live) {
      if (ownerPicture) {
        imageOk = true;
      } else {
        try { await saveQuoteImageNow({ ...q, id }, id); imageOk = true; }
        catch (e) { console.error('quotation image before send failed', e); }
      }
      try {
        await updateDoc(doc(db, 'quotations', id), {
          status: 'Sent', sentAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
        setQuotes(rows => rows.map(r => r.id === id ? { ...r, status: 'Sent' } : r));
        await syncProjectStatus({ ...q, id }, 'Sent');
      } catch (e) {
        console.error(e);
        setLoadError('Could not mark the quotation as sent.');
        return;
      }
    } else {
      setQuotes(rows => rows.map(r => r.id === id ? { ...r, status: 'Sent' } : r));
    }
    showToast(imageOk
      ? 'Quotation sent to the client portal with its letterhead image.'
      : 'Quotation sent — the image could not be built this time.');
  };

  // ── Save (create or update) ──────────────────────────────────────
  const handleSave = async (sendNow = false) => {
    // Drafts can be saved without a client — only sending needs one.
    if (sendNow && !form.clientId) { setFormError('Select a client before sending the quotation.'); return; }
    if (!form.projectTitle.trim()) { setFormError('Enter the project / service title.'); return; }
    const items = form.items.filter(i => i.label.trim() && toInt(i.amount) > 0)
      .map(i => ({
        id: i.id,
        label: i.label.trim(),
        ...(i.sub ? { sub: String(i.sub).trim() } : {}),
        ...(toInt(i.standardAmount) > 0 ? { standardAmount: toInt(i.standardAmount) } : {}),
        amount: toInt(i.amount),
      }));
    if (!items.length) { setFormError('Add at least one line item with a description and amount.'); return; }

    const subtotal  = items.reduce((s,i) => s + i.amount, 0);
    const advPct    = toInt(form.advancePct);
    const discRaw   = Math.max(0, toInt(form.discountValue));
    const discAmt   = form.discountMode === 'percent'
      ? Math.min(subtotal, Math.round(subtotal * Math.min(100, discRaw) / 100))
      : form.discountMode === 'amount' ? Math.min(subtotal, discRaw) : 0;
    const tot       = Math.max(0, subtotal - discAmt);
    const advManual = !!form.advanceManual && String(form.advanceAmount).trim() !== '';
    const finalAdv  = advManual
      ? Math.min(tot, Math.max(0, toInt(form.advanceAmount)))
      : Math.round(tot * advPct / 100);
    // Money audit — an edit that moves the total, the discount or the advance
    // leaves a who/when line, exactly like a payment does.
    const currentQuote = editId ? quotes.find(q => q.id === editId) : null;
    const moneyLog = Array.isArray(currentQuote?.moneyLog) ? [...currentQuote.moneyLog] : [];
    if (currentQuote) {
      const changes = [];
      if (toInt(currentQuote.totalAmount) !== tot) {
        changes.push(`Total ${formatLKR(currentQuote.totalAmount)} → ${formatLKR(tot)}`
          + (discAmt > 0 ? ` (items ${formatLKR(subtotal)} − discount ${formatLKR(discAmt)})` : ''));
      }
      if (toInt(currentQuote.advanceAmount) !== finalAdv) {
        changes.push(`Advance ${formatLKR(currentQuote.advanceAmount)} → ${formatLKR(finalAdv)}`
          + (advManual ? ' (set by hand)' : ` (${advPct}%)`));
      }
      if (changes.length) {
        moneyLog.push({
          at: new Date().toISOString(), by: adminName, kind: 'edit',
          text: changes.join(' · '),
        });
      }
    }

    const base = {
      clientId:     form.clientId,
      clientName:   clientSel?.name || '',
      clientCompany:clientSel?.company || '',
      service:      form.service || '',
      templateId:   form.templateId || null,
      templateCode: tplSel?.serviceCode || '',
      tagline:      form.tagline || '',
      seoDeliverables: Array.isArray(form.seoDeliverables) ? form.seoDeliverables : [],
      seoNote:      form.seoNote || '',
      projectTitle: form.projectTitle.trim(),
      description:  form.description,
      scope:        form.scope,
      customFields: form.customFields
        .map(f => ({ id:f.id, label:String(f.label || '').trim(), value:String(f.value || '').trim() }))
        .filter(f => f.label),
      items,
      subtotal,
      discountMode: form.discountMode === 'percent' || form.discountMode === 'amount' ? form.discountMode : 'none',
      discountValue: discRaw,
      discountAmount: discAmt,
      totalAmount:  tot,
      advancePct:   advPct,
      advanceAmount: finalAdv,
      advanceManual: advManual,
      terms:        form.terms,
      paymentTerms: form.paymentTerms,
      notes:        form.notes,
      laptopShot:   form.laptopShot || '',
      phoneShot:    form.phoneShot || '',
      shotFit:      form.shotFit || null,
      // Studio-typed letterhead text — preserved on every plain save so a
      // later auto-repaint prints the same wording the owner approved.
      ...(form.letterhead ? { letterhead: form.letterhead } : {}),
      quoteRows:    form.quoteRows || null,
      validUntil:   form.validUntil,
      updatedAt:    serverTimestamp(),
      ...(currentQuote && moneyLog.length !== (currentQuote.moneyLog || []).length ? { moneyLog } : {}),
    };

    setSaving(true);
    setFormError('');

    // A manually edited letterhead (Image Studio) is never auto-repainted on a
    // plain save — the admin's edited image is the one that goes out. BUT that
    // only holds while the save does not change what the letterhead prints:
    // keeping an edited picture across a row/screenshot edit is precisely how a
    // quotation went on showing the same old image after every change.
    const printedSig = (o) => JSON.stringify([o?.quoteRows ?? null, o?.laptopShot ?? '', o?.phoneShot ?? '',
      o?.shotFit ?? null, o?.letterhead ?? null]);
    const keepEditedImage = !!(currentQuote?.renderImage?.edited && currentQuote?.renderImage?.path)
      && printedSig(currentQuote) === printedSig(form);

    try {
      let savedId = editId || null;
      let savedQuote = null;
      if (editId) {
        const current = quotes.find(q => q.id === editId);
        const patch = { ...base };
        if (live) {
          await updateDoc(doc(db, 'quotations', editId), patch);
        } else {
          setQuotes(p => p.map(q => q.id === editId ? { ...q, ...patch } : q));
        }
        savedQuote = { ...(current || {}), ...base, ...patch, id: editId };
      } else {
        const svcHint = `${form.projectTitle || ''} ${form.serviceCategory || ''} ${form.items?.map(i => i.description).join(' ') || ''}`;
        const quotationNo = await nextQuotationNumber(svcHint, quotes, live);
        // Link to the client's open pipeline project (created when the lead was accepted)
        const linkedProj = await findLinkedProject(form.clientId, form.projectTitle);
        // Always created as Draft — it flips to Sent only after the
        // letterhead image is stored, so the client never sees a
        // quotation without its image.
        const docData = { ...base, quotationNo, projectId: linkedProj?.id || null, paidTotal:0, paymentsCount:0,
                          status: 'Draft', createdAt: serverTimestamp() };
        if (live) {
          const ref = await addDoc(collection(db, 'quotations'), docData);
          savedId = ref.id;
          savedQuote = { ...docData, id: ref.id };
        } else {
          const localId = `QT${Date.now()}`;
          setQuotes(p => [{ id:localId, ...docData, createdAt: new Date().toISOString() }, ...p]);
          savedId = localId;
          savedQuote = { ...docData, id: localId };
        }
      }
      setSaving(false);
      closeForm();
      if (savedId) setSelected(savedId);
      // Automatic image (paint → upload → renderImage) and send when asked.
      if (savedQuote) {
        if (sendNow) await sendQuoteWithImage(savedQuote, savedId, { forceRepaint: !keepEditedImage });
        else if (keepEditedImage) showToast('Saved — your edited letterhead image is kept.');
        else await autoQuoteImage(savedQuote, savedId, false);
      }
    } catch (e) {
      console.error(e);
      setFormError('Could not save the quotation. Please try again.');
      setSaving(false);
    }
  };

  // ── Lifecycle actions ────────────────────────────────────────────
  const patchQuote = async (qid, patch) => {
    if (live) {
      try { await updateDoc(doc(db, 'quotations', qid), { ...patch, updatedAt: serverTimestamp() }); }
      catch (e) { console.error(e); setLoadError('Could not update the quotation.'); return; }
    } else {
      setQuotes(p => p.map(q => q.id === qid ? { ...q, ...patch } : q));
    }
    // Keep the linked project in step (Sent → quotation_sent, etc.)
    if (patch.status) {
      const q = quotes.find(x => x.id === qid);
      if (q) await syncProjectStatus({ ...q, ...patch }, patch.status);
    }
  };

  // Send to Client = save the letterhead image first, then mark Sent.
  const handleSend = async (qid) => {
    const q = quotes.find(x => x.id === qid);
    if (!q) return;
    if (!q.clientId) {
      showToast('This draft has no client — select one, then send.');
      openEdit(q);
      return;
    }
    await sendQuoteWithImage(q, qid);
  };

  // Re-deliver an already-sent quotation after its image was edited.
  // The saved image is reused as-is (never repainted) and the client's
  // portal shows the fresh copy instantly.
  const handleResendImage = async (qid) => {
    const q = quotes.find(x => x.id === qid);
    if (!q) return;
    await sendQuoteWithImage(q, qid);
  };
  const handleAccept    = (qid) => patchQuote(qid, { status:'Accepted', acceptedAt: serverTimestamp() });
  const handleStartWork = (qid) => patchQuote(qid, { status:'In Progress' });

  // ── Client-uploaded advance payment receipts ─────────────────────
  // Verify marks the photo approved (then use Record Payment to stamp
  // Advance Paid); Reject sends the client a reason so they re-upload.
  const reviewProof = async (p, status, { openPaymentAfter = false } = {}) => {
    let reviewNote = '';
    if (status === 'Rejected') {
      const reason = window.prompt('Reason for rejection (shown to the client):', 'Receipt not readable — please upload a clearer photo.');
      if (reason === null) return;
      reviewNote = reason || 'The receipt could not be verified.';
    }
    try {
      await updateDoc(doc(db, 'paymentProofs', p.id), {
        status,
        reviewNote,
        reviewedBy: adminName,
        reviewedAt: serverTimestamp(),
      });
      if (status === 'Verified' && openPaymentAfter && p.quotationId) {
        const targetQ = quotes.find(x => x.id === p.quotationId);
        if (targetQ) {
          setSelected(targetQ.id);
          setPayForm({
            amount: String(toInt(p.amount) || ''),
            date: todayISO(),
            method: 'Bank Transfer',
            reference: p.note || p.quotationNo || '',
            notes: `Advance slip verified by ${adminName}`,
          });
          setPayError('');
          setPayOpen(true);
        }
      }
    } catch (e) { console.error('Failed to review payment receipt', e); }
  };

  // ── Duplicate (always creates a new Draft) ───────────────────────
  const handleDuplicate = async (q) => {
    const base = {
      clientId:q.clientId, clientName:q.clientName, clientCompany:q.clientCompany,
      service:q.service || '', templateId:q.templateId || null, templateCode:q.templateCode || '',
      projectTitle:q.projectTitle, description:q.description || '', scope:q.scope || '',
      items:(q.items || []).map(b => ({ id:buid(), label:b.label, amount:toInt(b.amount) })),
      customFields:(q.customFields || []).map(f => ({ id:buid(), label:f.label || '', value:f.value || '' })),
      quoteRows:q.quoteRows || null,
      // Screenshots (and their crop) belong to the original client's project,
      // so a duplicate starts without them.
      subtotal: subtotalOf(q),
      discountMode:q.discountMode || 'none', discountValue:toInt(q.discountValue), discountAmount:discountOf(q),
      totalAmount:toInt(q.totalAmount), advancePct:toInt(q.advancePct),
      advanceAmount:advanceOf(q), advanceManual:isManualAdvance(q),
      terms:q.terms || '', paymentTerms:q.paymentTerms || '', notes:q.notes || '',
      validUntil:q.validUntil || '',
      paidTotal:0, paymentsCount:0, status:'Draft', updatedAt: serverTimestamp(),
    };
    const svcHint = `${q.projectTitle || ''} ${q.serviceCategory || ''}`;
    const quotationNo = await nextQuotationNumber(svcHint, quotes, live);
    if (live) {
      try {
        await addDoc(collection(db, 'quotations'), { ...base, quotationNo, createdAt: serverTimestamp() });
      } catch (e) { console.error(e); setLoadError('Could not duplicate the quotation.'); }
    } else {
      setQuotes(p => [{ id:`QT${Date.now()}`, ...base, quotationNo, createdAt: new Date().toISOString() }, ...p]);
    }
  };

  // ── Delete ───────────────────────────────────────────────────────
  // A quotation can always be removed. Saved payment receipts / paid invoices
  // are NOT touched — they live in Invoice Centre as the money history, so
  // deleting a quotation can never erase proof that money was received.
  const askDelete = (q) =>
    setDelConfirm({ row:q, hadPayments: toInt(q.paidTotal) > 0 || toInt(q.paymentsCount) > 0 });

  const handleDelete = async () => {
    const { row } = delConfirm;
    if (live) {
      try { await deleteDoc(doc(db, 'quotations', row.id)); }
      catch (e) { console.error(e); }
    } else {
      setQuotes(p => p.filter(q => q.id !== row.id));
    }
    setDelConfirm(null);
    if (selected === row.id) setSelected(null);
  };

  // ── Record payment ───────────────────────────────────────────────
  const openPay = (q) => {
    // Pre-fill the advance the quotation asks for (the exact figure, not the
    // rounded percentage) — the admin still types over it if the client sent
    // something different.
    const bal = balanceOf(q);
    const adv = advanceOf(q);
    const suggest = toInt(q.paidTotal) === 0 && adv > 0 ? String(Math.min(adv, bal)) : '';
    setPayForm({ ...EMPTY_PAY, date: todayISO(), amount: suggest });
    setPayError('');
    setSelected(q.id);
    setPayOpen(true);
  };

  // Mirror a recorded payment into the Invoices module as a paid invoice, so
  // the advance does not live only inside the quotation. Best-effort: a failed
  // invoice never rolls back a payment the client already made.
  const createPaymentInvoice = async (q, pay, kind, amt, paymentId) => {
    if (!live) return null;
    try {
      const invoiceNo = await nextInvoiceNumber();
      const client = clients.find(c => c.id === q.clientId) || null;
      const ref = await addDoc(collection(db, 'invoices'), {
        invoiceNo,
        clientId: q.clientId || '',
        clientName: q.clientName || client?.name || 'Client',
        clientCompany: q.clientCompany || client?.company || '',
        clientEmail: client?.loginEmail || client?.email || '',
        description: `${KIND_LABEL[kind]} received — ${q.projectTitle || q.quotationNo || 'Quotation'}`,
        milestone: kind === 'Advance' ? 'Advance Payment' : kind === 'Final' ? 'Final Delivery' : 'Development Milestone',
        amountValue: amt,
        amount: `LKR ${amt.toLocaleString('en-US')}`,
        status: 'paid',
        issuedAt: pay.date,
        paidAt: pay.date,
        quotationId: q.id,
        quotationNo: q.quotationNo || '',
        paymentId: paymentId || '',
        receiptNo: pay.receiptNo || '',
        paymentKind: kind,
        recordedBy: adminName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { id: ref.id, invoiceNo };
    } catch (e) {
      console.error('linked invoice failed', e);
      return null;
    }
  };

  const handlePaySave = async () => {
    if (!sel) return;
    const amt = toInt(payForm.amount);
    if (amt <= 0)         { setPayError('Enter a payment amount greater than 0.'); return; }
    if (amt > selBalance) { setPayError(`Payment cannot exceed the balance due (${formatLKR(selBalance)}).`); return; }

    setPayBusy(true);
    setPayError('');

    const receiptNo = live ? await nextNumber('receipts', 'R') : `R-${Date.now().toString().slice(-6)}`;
    const kind = paymentKindOf(sel, amt);
    const date = payForm.date || todayISO();
    const pay = {
      quotationId: sel.id,
      quotationNo: sel.quotationNo || '',
      clientId:    sel.clientId,
      clientName:  sel.clientName || '',
      clientCompany: sel.clientCompany || '',
      amount:      amt,
      date,
      method:      payForm.method,
      reference:   payForm.reference || '',
      notes:       payForm.notes || '',
      receiptNo,
      kind,
      recordedBy:  adminName,
      recordedByEmail: adminEmail,
      balanceBefore: selBalance,
      balanceAfter: Math.max(0, selBalance - amt),
      createdAt:   serverTimestamp(),
    };

    // Auto status: Accepted → Advance Paid → In Progress → Completed (balance 0)
    const paidTotal = selPaid + amt;
    const nextSt = paidTotal >= toInt(sel.totalAmount) || selBalance - amt <= 0 ? 'Completed'
      : (sel.status === 'In Progress' ? 'In Progress' : 'Advance Paid');

    const nowIso = new Date().toISOString();
    const prevLog = Array.isArray(sel.moneyLog) ? sel.moneyLog : [];

    try {
      let invoiceNo = '';
      let paymentId = '';
      if (live) {
        const ref = await addDoc(collection(db, 'payments'), pay);
        paymentId = ref.id;
        // Park the payment in the Invoices module (the advance included).
        const inv = await createPaymentInvoice(sel, { ...pay, date }, kind, amt, paymentId);
        if (inv) {
          invoiceNo = inv.invoiceNo;
          try { await updateDoc(doc(db, 'payments', ref.id), { invoiceNo, invoiceId: inv.id }); }
          catch (e) { console.error('payment → invoice link failed', e); }
        }
        await syncFinanceIncome({
          paymentId: ref.id,
          payment: { ...pay, invoiceNo, invoiceId: inv?.id || '' },
          adminName,
          adminEmail: adminEmail || '',
          live,
        });

        const quotePatch = {
          paidTotal,
          paymentsCount: toInt(sel.paymentsCount) + 1,
          status: nextSt,
          moneyLog: [...prevLog, {
            at: nowIso, by: adminName, kind:'payment',
            text: `${KIND_LABEL[kind]} of ${formatLKR(amt)} recorded — ${receiptNo}`
              + ` · balance ${formatLKR(selBalance)} → ${formatLKR(Math.max(0, selBalance - amt))}`
              + (invoiceNo ? ` · invoice ${invoiceNo}` : ''),
          }],
          updatedAt: serverTimestamp(),
        };
        // A manual balance follows the money: reduce it by what was just paid.
        if (isManualBalance(sel)) quotePatch.balanceOverride = Math.max(0, toInt(sel.balanceOverride) - amt);

        await updateDoc(doc(db, 'quotations', sel.id), quotePatch);
        setReceipt({ ...pay, id: paymentId, invoiceNo, createdAt: new Date() });
        // Advance paid / fully paid → move the linked project forward too
        await syncProjectStatus({ ...sel }, nextSt);
      } else {
        const pid = `pay${Date.now()}`;
        const devPay = { ...pay, id: pid, createdAt: nowIso };
        setDevPayments(p => [devPay, ...p]);
        await syncFinanceIncome({ paymentId: pid, payment: devPay, adminName, adminEmail: adminEmail || '', live });
        setQuotes(p => p.map(q => q.id === sel.id
          ? {
              ...q, paidTotal, paymentsCount:toInt(sel.paymentsCount)+1, status:nextSt,
              ...(isManualBalance(sel) ? { balanceOverride: Math.max(0, toInt(sel.balanceOverride) - amt) } : {}),
              moneyLog: [...prevLog, {
                at: nowIso, by: adminName, kind:'payment',
                text: `${KIND_LABEL[kind]} of ${formatLKR(amt)} recorded — ${receiptNo}`
                  + ` · balance ${formatLKR(selBalance)} → ${formatLKR(Math.max(0, selBalance - amt))}`,
              }],
            }
          : q));
        setReceipt({ ...pay, id: pid, createdAt: new Date() });
      }
      setPayOpen(false);
      setPayForm(EMPTY_PAY);
      if (invoiceNo) showToast(`Payment recorded — invoice ${invoiceNo} was added to the Invoices module.`);
    } catch (e) {
      console.error(e);
      setPayError('Could not record the payment. Please try again.');
    }
    setPayBusy(false);
  };

  // ── Manual balance override ──────────────────────────────────────
  const openBalance = () => {
    if (!sel) return;
    setBalValue(String(balanceOf(sel)));
    setBalReason('');
    setBalError('');
    setBalOpen(true);
  };

  const handleBalanceSave = async () => {
    if (!sel) return;
    if (String(balValue).trim() === '') { setBalError('Enter the balance — 0 means fully settled.'); return; }
    const val = toInt(balValue);
    if (val < 0) { setBalError('Balance cannot be negative.'); return; }

    const now = new Date().toISOString();
    const before = balanceOf(sel);
    const reason = balReason.trim() || 'Adjusted by admin';
    const prevLog = Array.isArray(sel.moneyLog) ? sel.moneyLog : [];

    // Keep the lifecycle honest when the balance lands on zero (or leaves it).
    let nextSt = sel.status;
    if (val === 0 && sel.status !== 'Completed') nextSt = 'Completed';
    if (val > 0 && sel.status === 'Completed') nextSt = 'In Progress';

    const patch = {
      balanceManual: true,
      balanceOverride: val,
      balanceSetAt: now,
      balanceSetBy: adminName,
      moneyLog: [...prevLog, {
        at: now, by: adminName, kind:'balance',
        text: `Balance set manually: ${formatLKR(before)} → ${formatLKR(val)} — ${reason}`,
      }],
      ...(nextSt !== sel.status ? { status: nextSt } : {}),
      updatedAt: serverTimestamp(),
    };
    const localPatch = { ...patch };
    delete localPatch.updatedAt;

    setBalBusy(true);
    setBalError('');
    try {
      if (live) {
        await updateDoc(doc(db, 'quotations', sel.id), patch);
        if (nextSt !== sel.status) await syncProjectStatus({ ...sel }, nextSt);
      }
      setQuotes(rows => rows.map(q => q.id === sel.id ? { ...q, ...localPatch } : q));
      setBalOpen(false);
      showToast(`Balance for ${sel.quotationNo || sel.id} is now ${formatLKR(val)}.`);
    } catch (e) {
      console.error(e);
      setBalError('Could not save the balance. Please try again.');
    } finally {
      setBalBusy(false);
    }
  };

  const handleBalanceReset = async () => {
    if (!sel) return;
    const now = new Date().toISOString();
    const prevLog = Array.isArray(sel.moneyLog) ? sel.moneyLog : [];
    const patch = {
      balanceManual: false,
      balanceOverride: null,
      balanceSetAt: now,
      balanceSetBy: adminName,
      moneyLog: [...prevLog, {
        at: now, by: adminName, kind:'balance',
        text: `Manual balance cleared — back to automatic (${formatLKR(autoBalanceOf(sel))})`,
      }],
      updatedAt: serverTimestamp(),
    };
    const localPatch = { ...patch };
    delete localPatch.updatedAt;

    setBalBusy(true);
    setBalError('');
    try {
      if (live) await updateDoc(doc(db, 'quotations', sel.id), patch);
      setQuotes(rows => rows.map(q => q.id === sel.id ? { ...q, ...localPatch } : q));
      setBalOpen(false);
      showToast(`Balance is automatic again — ${formatLKR(autoBalanceOf(sel))} due.`);
    } catch (e) {
      console.error(e);
      setBalError('Could not reset the balance. Please try again.');
    } finally {
      setBalBusy(false);
    }
  };

  // ── Action guards ────────────────────────────────────────────────
  const canEdit = (q) => toInt(q.paidTotal) === 0;                     // locked once money moves
  const canPay  = (q) => balanceOf(q) > 0 && q.status !== 'Draft';

  // ── Render ───────────────────────────────────────────────────────
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

      <style>{`
        @media (max-width: 1100px) {
          .qt-split  { grid-template-columns: 1fr !important; }
          .qt-sticky { position: static !important; }
        }
        /* Phone view: panels arrive as app-style bottom sheets */
        .qt-sheet-backdrop { display: none; }
        .qt-sheet-grip { display: none; }
        @media (max-width: 640px) {
          .qt-sheet-backdrop {
            display: block; position: fixed; inset: 0; z-index: 149;
            background: rgba(0,0,0,0.55); backdrop-filter: blur(3px);
            animation: qtFade 0.2s ease;
          }
          .qt-form-sheet {
            display: flex !important;
            flex-direction: column !important;
            gap: 12px !important;
            width: 100% !important;
          }
          .qt-form-sheet .qt-sheet-grip { display: none !important; }
          .qt-form-sheet .qt-sticky { position: static !important; max-height: none !important; overflow: visible !important; }
          .qt-detail-sheet {
            position: fixed !important;
            left: 0; right: 0; bottom: 0; top: auto !important;
            width: 100% !important; max-width: 100% !important;
            max-height: 92dvh !important; height: auto !important;
            overflow-y: auto !important; -webkit-overflow-scrolling: touch;
            z-index: 150;
            margin: 0 !important;
            padding: 0 12px calc(14px + env(safe-area-inset-bottom)) !important;
            border-radius: 22px 22px 0 0 !important;
            background: #06112B !important;
            border-left: none !important; border-right: none !important; border-bottom: none !important;
            box-shadow: 0 -24px 70px rgba(0,0,0,0.65);
            animation: qtSheetUp 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
          }
          .qt-detail-sheet > div:first-child,
          .qt-detail-sheet .qt-detail-head { border-radius: 22px 22px 0 0; }
          .qt-detail-body { max-height: none !important; overflow: visible !important; padding-bottom: 6px !important; }
          .qt-sheet-grip {
            display: flex; justify-content: center; align-items: center;
            grid-column: 1 / -1; padding: 10px 0 4px; position: sticky; top: 0; z-index: 4;
            background: inherit; border-radius: 22px 22px 0 0;
          }
          .qt-sheet-grip span { width: 44px; height: 4px; border-radius: 99px; background: rgba(145,160,188,0.5); }
          @keyframes qtSheetUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
          @keyframes qtFade { from { opacity: 0; } to { opacity: 1; } }
        }
        @media print {
          body * { visibility: hidden !important; }
          .receipt-print, .receipt-print * { visibility: visible !important; }
          .receipt-print { position: fixed; left: 0; top: 0; width: 100%; background: #fff; }
        }
      `}</style>

      {loadError && (
        <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 14px', borderRadius:10,
          background:'rgba(240,90,103,0.1)', border:'1px solid rgba(240,90,103,0.35)', color:C.red, fontSize:12 }}>
          <AlertTriangle size={14}/> {loadError}
        </div>
      )}

      {/* ═══════════════ CREATE / EDIT FORM ═══════════════ */}
      {view === 'form' && (
        <>
        <div className="qt-split qt-form-sheet" style={{ display:'grid', gridTemplateColumns:'1fr 340px', gap:16, alignItems:'start' }}>
          <div className="qt-sheet-grip"><span/></div>

          {/* Left — form */}
          <div style={{ display:'flex', flexDirection:'column', gap:12, minWidth:0 }}>

            <ERPPanel>
              <div style={{ padding:'14px 18px', display:'flex', justifyContent:'space-between', alignItems:'center', gap:10 }}>
                <div>
                  <div style={{ fontSize:14, fontWeight:800, color:C.text }}>{editId ? 'Edit Quotation' : 'New Quotation'}</div>
                  <div style={{ fontSize:11, color:C.muted, marginTop:1 }}>
                    Client → Service → Template, then edit and save as draft or send to the client
                  </div>
                </div>
                <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                  <ERPBtn variant="secondary" onClick={() => saveQuotationProposalPdf(formPreview, bankDetails)} title="Download 3-page formal PDF quotation">
                    <FileText size={13}/> Proposal PDF
                  </ERPBtn>
                  <ERPBtn variant="secondary" onClick={() => setStudioOpen(true)} title="Preview the letterhead and export as image / PDF">
                    <ImageIcon size={13}/> Letterhead / Image
                  </ERPBtn>
                  <ERPBtn variant="ghost" onClick={closeForm}>✕ Cancel</ERPBtn>
                </div>
              </div>
            </ERPPanel>

            {formError && (
              <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 14px', borderRadius:10,
                background:'rgba(245,185,66,0.08)', border:'1px solid rgba(245,185,66,0.35)', color:C.amber, fontSize:12 }}>
                <AlertTriangle size={14}/> {formError}
              </div>
            )}

            {/* Step 1 — Client & project */}
            <ERPPanel>
              <ERPPanelHeader title="1 · Client & Project" icon="👤"/>
              <div style={{ padding:'14px 18px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:12 }}>
                <ERPSelect label="Client" value={form.clientId} required placeholder="Select client..."
                  onChange={e => setForm(p => ({ ...p, clientId:e.target.value }))}
                  options={clients.map(c => ({ value:c.id, label:`${c.name}${c.company ? ` — ${c.company}` : ''}` }))}/>
                <ERPInput label="Project / Service Title" value={form.projectTitle} required
                  onChange={e => setForm(p => ({ ...p, projectTitle:e.target.value }))}
                  placeholder="e.g. Corporate Website Redesign"/>
              </div>
            </ERPPanel>

            {/* Step 2 — Service & template */}
            <ERPPanel>
              <ERPPanelHeader title="2 · Service & Template" icon="📄"/>
              <div style={{ padding:'14px 18px', display:'flex', flexDirection:'column', gap:12 }}>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:12 }}>
                  <ERPSelect label="Service" value={form.service} placeholder="Select service..."
                    onChange={e => setForm(p => ({ ...p, service:e.target.value, templateId:'',
                      description:'', scope:'', terms:'', paymentTerms:'',
                      items:[{ id:buid(), label:'', amount:'' }], customFields:[] }))}
                    options={services.map(s => ({ value:s, label:s }))}/>
                  <ERPSelect label="Quotation Template" value={form.templateId}
                    placeholder={form.service ? 'Select template...' : 'Select a service first'}
                    onChange={e => onTemplateChange(e.target.value)}
                    options={tplOptions.map(t => ({ value:t.id,
                      label:`${t.templateName || t.serviceName}${t.serviceCode ? ` (${t.serviceCode})` : ''}` }))}/>
                </div>
                <div style={{ fontSize:11, color:C.muted, display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
                  <Info size={12}/> Template details are <b style={{ color:C.subtle }}>copied</b> into this quotation —
                  later template edits will not change it.
                </div>
              </div>
            </ERPPanel>

            {/* Step 3 — Description & scope + custom fields */}
            <ERPPanel>
              <ERPPanelHeader title="3 · Description & Scope" icon="📝"/>
              <div style={{ padding:'14px 18px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:12 }}>
                <ERPTextarea label="Description" value={form.description} rows={4}
                  onChange={e => setForm(p => ({ ...p, description:e.target.value }))}
                  placeholder="Short summary of the engagement..."/>
                <ERPTextarea label="Scope of Work (one item per line)" value={form.scope} rows={4}
                  onChange={e => setForm(p => ({ ...p, scope:e.target.value }))}
                  placeholder={'UI/UX design\nDevelopment\nDeployment'}/>
              </div>

              {/* Custom fields — add / remove / edit extra boxes */}
              <div style={{ padding:'0 18px 16px' }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8, flexWrap:'wrap', gap:6 }}>
                  <div style={{ fontSize:11, fontWeight:600, color:C.subtle }}>
                    Custom Fields <span style={{ color:C.muted, fontWeight:400 }}>(add your own boxes, e.g. Warranty · 12 months)</span>
                  </div>
                  <ERPBtn size="sm" variant="secondary" onClick={addField}><Plus size={12}/> Add Field</ERPBtn>
                </div>
                {form.customFields.length === 0 && (
                  <div style={{ fontSize:11, color:C.muted, padding:'8px 10px', borderRadius:8, background:'rgba(10,24,56,0.5)', border:`1px dashed ${C.border}` }}>
                    No custom fields — click “Add Field” to add your own.
                  </div>
                )}
                {form.customFields.map((f, idx) => (
                  <div key={f.id} style={{ display:'grid', gridTemplateColumns:'1fr 1fr 32px', gap:8, marginBottom:8, alignItems:'center' }}>
                    <input value={f.label} onChange={e => setField(f.id, 'label', e.target.value)}
                      placeholder={`Field ${idx+1} name — e.g. Warranty`}
                      style={{ background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, borderRadius:10, padding:'8px 12px',
                        color:C.text, fontSize:12, outline:'none', minWidth:0 }}
                      onFocus={e => e.target.style.borderColor = 'rgba(0,102,255,0.5)'}
                      onBlur={e => e.target.style.borderColor = C.border}/>
                    <input value={f.value} onChange={e => setField(f.id, 'value', e.target.value)}
                      placeholder="Value — e.g. 12 months"
                      style={{ background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, borderRadius:10, padding:'8px 12px',
                        color:C.text, fontSize:12, outline:'none', minWidth:0 }}
                      onFocus={e => e.target.style.borderColor = 'rgba(0,102,255,0.5)'}
                      onBlur={e => e.target.style.borderColor = C.border}/>
                    <button onClick={() => removeField(f.id)} title="Remove field"
                      style={{ background:'none', border:'none', cursor:'pointer', color:C.red, display:'flex', justifyContent:'center' }}>
                      <Trash2 size={14}/>
                    </button>
                  </div>
                ))}
              </div>
            </ERPPanel>

            {/* Step 4 — Line items */}
            <ERPPanel>
              <div style={{ padding:'14px 18px 8px' }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12 }}>
                  <div style={{ fontSize:13, fontWeight:700, color:C.text }}>4 · Line Items</div>
                  <ERPBtn size="sm" variant="secondary" onClick={addItem}><Plus size={12}/> Add Item</ERPBtn>
                </div>

                <div style={{ display:'grid', gridTemplateColumns:'1fr 105px 105px 32px', gap:8, padding:'6px 4px', marginBottom:4 }}>
                  <span style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px' }}>Description</span>
                  <span style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px', textAlign:'right' }}>Std (Opt)</span>
                  <span style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px', textAlign:'right' }}>Price (LKR)</span>
                  <span/>
                </div>

                {form.items.map((item, idx) => (
                  <div key={item.id} style={{ display:'grid', gridTemplateColumns:'1fr 105px 105px 32px', gap:8, marginBottom:8, alignItems:'center' }}>
                    <input value={item.label} onChange={e => setItem(item.id, 'label', e.target.value)}
                      placeholder={`Item ${idx+1} — e.g. UI/UX Design`}
                      style={{ background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, borderRadius:10, padding:'8px 12px',
                        color:C.text, fontSize:12, outline:'none', minWidth:0 }}
                      onFocus={e => e.target.style.borderColor = 'rgba(0,102,255,0.5)'}
                      onBlur={e => e.target.style.borderColor = C.border}/>
                    <input value={item.standardAmount || ''} onChange={e => setItem(item.id, 'standardAmount', e.target.value)}
                      type="number" min="0" placeholder="Std"
                      title="Optional standard price (crossed out on Proposal PDF if higher than quoted price)"
                      style={{ background:'rgba(10,24,56,0.55)', border:`1px solid ${C.border}`, borderRadius:10, padding:'8px 10px',
                        color:C.muted, fontSize:12, outline:'none', textAlign:'right', minWidth:0 }}
                      onFocus={e => e.target.style.borderColor = 'rgba(0,102,255,0.5)'}
                      onBlur={e => e.target.style.borderColor = C.border}/>
                    <input value={item.amount} onChange={e => setItem(item.id, 'amount', e.target.value)}
                      type="number" min="0" placeholder="0"
                      style={{ background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, borderRadius:10, padding:'8px 10px',
                        color:C.text, fontSize:12, outline:'none', textAlign:'right', minWidth:0 }}
                      onFocus={e => e.target.style.borderColor = 'rgba(0,102,255,0.5)'}
                      onBlur={e => e.target.style.borderColor = C.border}/>
                    <button onClick={() => removeItem(item.id)} disabled={form.items.length === 1}
                      style={{ background:'none', border:'none', cursor:form.items.length === 1 ? 'default' : 'pointer',
                        color:form.items.length === 1 ? C.border : C.red, display:'flex', justifyContent:'center' }}>
                      <Trash2 size={14}/>
                    </button>
                  </div>
                ))}

                <div style={{ display:'grid', gridTemplateColumns:'1fr 130px 32px', gap:8, padding:'10px 4px 4px', borderTop:`1px solid ${C.border}` }}>
                  <span style={{ fontSize:11, fontWeight:600, color:C.muted, textAlign:'right', paddingRight:8 }}>Items subtotal</span>
                  <span style={{ fontSize:12, fontWeight:700, color:C.subtle, textAlign:'right', paddingRight:12 }}>
                    LKR {subtotal.toLocaleString('en-US')}
                  </span>
                  <span/>
                  {discountAmount > 0 && (
                    <>
                      <span style={{ fontSize:11, fontWeight:600, color:C.muted, textAlign:'right', paddingRight:8 }}>
                        Discount {form.discountMode === 'percent' ? `(${discountRaw}%)` : ''}
                      </span>
                      <span style={{ fontSize:12, fontWeight:700, color:C.amber, textAlign:'right', paddingRight:12 }}>
                        − LKR {discountAmount.toLocaleString('en-US')}
                      </span>
                      <span/>
                    </>
                  )}
                  <span style={{ fontSize:12, fontWeight:800, color:C.text, textAlign:'right', paddingRight:8, paddingTop:4 }}>Total payable</span>
                  <span style={{ fontSize:15, fontWeight:900, color:C.text, textAlign:'right', paddingRight:12, paddingTop:2 }}>
                    LKR {total.toLocaleString('en-US')}
                  </span>
                  <span/>
                </div>
              </div>
            </ERPPanel>

            {/* Step 5 — Payment terms */}
            <ERPPanel>
              <ERPPanelHeader title="5 · Payment Terms" icon="💰"/>
              <div style={{ padding:'14px 18px', display:'flex', flexDirection:'column', gap:14 }}>
                {/* Discount — optional, keeps the item list untouched */}
                <div>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, flexWrap:'wrap', marginBottom:8 }}>
                    <label style={{ fontSize:11, fontWeight:600, color:C.subtle }}>Discount (optional)</label>
                    <div style={{ display:'flex', gap:5 }}>
                      {[
                        { id:'none',    label:'No discount' },
                        { id:'amount',  label:'LKR' },
                        { id:'percent', label:'%' },
                      ].map(d => (
                        <button key={d.id} type="button"
                          onClick={() => setForm(p => ({ ...p, discountMode:d.id, discountValue:d.id === 'none' ? '' : p.discountValue }))}
                          style={{
                            padding:'4px 10px', borderRadius:16, fontSize:10.5, fontWeight:700, cursor:'pointer',
                            background: form.discountMode === d.id ? 'rgba(245,185,66,0.16)' : 'rgba(10,24,56,0.8)',
                            color: form.discountMode === d.id ? C.amber : C.muted,
                            border:`1px solid ${form.discountMode === d.id ? 'rgba(245,185,66,0.45)' : C.border}`,
                          }}>
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {form.discountMode !== 'none' && (
                    <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
                      <input type="number" min={0} max={form.discountMode === 'percent' ? 100 : undefined}
                        value={form.discountValue}
                        onChange={e => setForm(p => ({ ...p, discountValue:e.target.value }))}
                        placeholder={form.discountMode === 'percent' ? 'e.g. 5' : 'e.g. 2000'}
                        style={{ width:120, background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, borderRadius:8,
                          padding:'7px 10px', color:C.text, fontSize:12, outline:'none' }}/>
                      <span style={{ fontSize:11, color:C.muted }}>{form.discountMode === 'percent' ? '%' : 'LKR'} off</span>
                      <span style={{ fontSize:12, fontWeight:800, color:C.amber }}>
                        = − LKR {discountAmount.toLocaleString('en-US')}
                      </span>
                      <span style={{ fontSize:10.5, color:C.muted }}>Total payable LKR {total.toLocaleString('en-US')}</span>
                    </div>
                  )}
                </div>

                <div style={{ height:1, background:C.border }}/>

                <div>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8, flexWrap:'wrap', gap:6 }}>
                    <label style={{ fontSize:11, fontWeight:600, color:C.subtle }}>Advance Payment</label>
                    <div style={{ display:'flex', gap:8, alignItems:'center' }}>
                      <input type="number" min={0} max={100} value={form.advancePct}
                        onChange={e => setForm(p => ({ ...p, advancePct:Math.min(100, Math.max(0, Number(e.target.value) || 0)), advanceManual:false }))}
                        style={{ width:50, background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, borderRadius:7,
                          padding:'4px 8px', color:C.text, fontSize:12, outline:'none', textAlign:'center' }}/>
                      <span style={{ fontSize:12, color:C.muted }}>%</span>
                      <span style={{ fontSize:12, fontWeight:700, color:C.muted }}>= LKR {autoAdvance.toLocaleString('en-US')}</span>
                    </div>
                  </div>
                  <input type="range" min={0} max={100} value={form.advancePct}
                    onChange={e => setForm(p => ({ ...p, advancePct:Number(e.target.value), advanceManual:false }))}
                    style={{ width:'100%', accentColor:C.blue }}/>
                  <div style={{ display:'flex', justifyContent:'space-between', fontSize:10, color:C.muted, marginTop:2 }}>
                    <span>0%</span><span>50%</span><span>100%</span>
                  </div>

                  {/* Exact figure the client pays — typing here wins over the % */}
                  <div style={{ marginTop:12, padding:'10px 12px', borderRadius:10,
                    background: form.advanceManual ? 'rgba(0,217,255,0.07)' : 'rgba(10,24,56,0.6)',
                    border:`1px solid ${form.advanceManual ? 'rgba(0,217,255,0.35)' : C.border}` }}>
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                      <label style={{ fontSize:10.5, fontWeight:600, color:C.subtle }}>
                        Advance amount (LKR) — type the exact amount received
                      </label>
                      {form.advanceManual && (
                        <button type="button"
                          onClick={() => setForm(p => ({ ...p, advanceManual:false, advanceAmount:'' }))}
                          style={{ background:'none', border:'none', color:C.cyan, fontSize:10, fontWeight:700, cursor:'pointer' }}>
                          Use {form.advancePct}% instead
                        </button>
                      )}
                    </div>
                    <div style={{ display:'flex', gap:8, alignItems:'center', marginTop:6, flexWrap:'wrap' }}>
                      <input type="number" min={0} max={total}
                        value={form.advanceManual ? form.advanceAmount : String(advancePreview || '')}
                        onChange={e => setForm(p => ({ ...p, advanceAmount:e.target.value, advanceManual:true }))}
                        style={{ width:150, background:'rgba(10,24,56,0.8)',
                          border:`1px solid ${form.advanceManual ? 'rgba(0,217,255,0.5)' : C.border}`, borderRadius:8,
                          padding:'7px 10px', color:C.text, fontSize:13, fontWeight:700, outline:'none', textAlign:'right' }}/>
                      {form.advanceManual && (
                        <span style={{ fontSize:9.5, fontWeight:800, color:C.cyan, padding:'2px 7px', borderRadius:5,
                          background:'rgba(0,217,255,0.12)', border:'1px solid rgba(0,217,255,0.3)' }}>
                          SET BY HAND
                        </span>
                      )}
                      <span style={{ fontSize:10.5, color:C.muted }}>
                        Balance after advance: LKR {Math.max(0, total - advancePreview).toLocaleString('en-US')}
                      </span>
                    </div>
                  </div>
                </div>

                <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:12 }}>
                  <ERPInput label="Valid Until" value={form.validUntil} type="date"
                    onChange={e => setForm(p => ({ ...p, validUntil:e.target.value }))}/>
                  <ERPInput label="Payment Terms" value={form.paymentTerms}
                    onChange={e => setForm(p => ({ ...p, paymentTerms:e.target.value }))}
                    placeholder="e.g. 30% advance, rest on delivery"/>
                </div>
              </div>
            </ERPPanel>

            {/* Step 6 — T&C and notes */}
            <ERPPanel>
              <ERPPanelHeader title="6 · Terms & Notes" icon="📑"/>
              <div style={{ padding:'14px 18px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))', gap:12 }}>
                <ERPTextarea label="Terms & Conditions" value={form.terms} rows={3}
                  onChange={e => setForm(p => ({ ...p, terms:e.target.value }))}
                  placeholder="Standard terms and conditions..."/>
                <ERPTextarea label="Notes" value={form.notes} rows={3}
                  onChange={e => setForm(p => ({ ...p, notes:e.target.value }))}
                  placeholder="e.g. Includes 3 months free support after launch..."/>
              </div>
            </ERPPanel>

            {/* Actions */}
            <div className="qt-form-actions" style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
              <ERPBtn variant="secondary" onClick={closeForm} style={{ flex:1, minWidth:110, justifyContent:'center' }}>Cancel</ERPBtn>
              <ERPBtn variant="ghost" onClick={() => handleSave(false)} disabled={saving}
                style={{ flex:1, minWidth:110, justifyContent:'center' }}>💾 Save Draft</ERPBtn>
              <ERPBtn variant="primary" onClick={() => handleSave(true)} disabled={saving || total === 0}
                style={{ flex:1, minWidth:110, justifyContent:'center' }}>
                {saving ? 'Saving...' : <><Send size={13}/> Save & Send</>}
              </ERPBtn>
            </div>
          </div>

          {/* Right — live preview */}
          <ERPPanel className="qt-sticky" style={{ position:'sticky', top:0, maxHeight:'calc(100vh - 110px)', overflowY:'auto' }}>
            <ERPPanelHeader title="Preview" icon="👁️"/>
            <div style={{ padding:18, display:'flex', flexDirection:'column', gap:12 }}>
              <div style={{ display:'flex', gap:6, background:'rgba(10,24,56,0.75)', padding:4, borderRadius:10, border:`1px solid ${C.border}` }}>
                <button type="button" onClick={() => setPreviewTab('proposal')} style={{
                  flex:1, padding:'6px 8px', borderRadius:7, border:'none', cursor:'pointer', fontSize:11, fontWeight:700,
                  background: previewTab === 'proposal' ? 'linear-gradient(135deg,#0066FF,#1787FF)' : 'transparent',
                  color: previewTab === 'proposal' ? '#fff' : C.muted,
                }}>📄 3-Page PDF Format</button>
                <button type="button" onClick={() => setPreviewTab('letterhead')} style={{
                  flex:1, padding:'6px 8px', borderRadius:7, border:'none', cursor:'pointer', fontSize:11, fontWeight:700,
                  background: previewTab === 'letterhead' ? 'linear-gradient(135deg,#0066FF,#1787FF)' : 'transparent',
                  color: previewTab === 'letterhead' ? '#fff' : C.muted,
                }}>🖼 Image Letterhead</button>
              </div>
              <div style={{ fontSize:11, color:C.muted }}>
                {editId ? 'Editing existing quotation' : 'New quotation — number is assigned on save'}
              </div>
              {previewTab === 'proposal' ? (
                <div style={{ background:'#fff', color:'#192230', borderRadius:10, padding:14, border:`1px solid ${C.border}`, display:'flex', flexDirection:'column', gap:10, fontSize:10.5 }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', borderBottom:'2px solid #0E73B9', paddingBottom:8 }}>
                    <img src="/logos/SMART_LOGO_LM_WTHOT_BG.png" alt="SMART" style={{ height:28, objectFit:'contain' }}/>
                    <div style={{ textAlign:'right', fontSize:8.5, color:'#5F6C7D', lineHeight:1.3 }}>
                      <div style={{ fontWeight:800, color:'#0F3B68', fontSize:9.5 }}>SMART (PVT) LTD</div>
                      <div>Trincomalee 31000, Sri Lanka</div>
                      <div>Reg. No. PV 0027791</div>
                    </div>
                  </div>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline' }}>
                    <div style={{ fontWeight:900, fontSize:14, color:'#0F3B68' }}>QUOTATION</div>
                    <div style={{ fontSize:8.5, color:'#5F6C7D' }}>3-Page A4 PDF</div>
                  </div>
                  <div style={{ fontSize:8.5, fontWeight:800, color:'#0E73B9', letterSpacing:'0.4px' }}>
                    {form.tagline || (form.service ? String(form.service).toUpperCase() : 'CORPORATE WEBSITE • ADMIN PANEL • DIGITAL PRESENCE')}
                  </div>
                  <div style={{ border:'1px solid #D0DBE8', borderRadius:4, overflow:'hidden' }}>
                    <div style={{ background:'#0F3B68', color:'#fff', display:'grid', gridTemplateColumns:'1fr 1fr', padding:'4px 8px', fontSize:8.5, fontWeight:700 }}>
                      <span>PREPARED FOR</span><span>PROJECT</span>
                    </div>
                    <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', padding:'6px 8px', fontSize:9.5, gap:8 }}>
                      <span style={{ fontWeight:700 }}>{clientSel?.company || clientSel?.name || 'Select client'}</span>
                      <span style={{ fontWeight:700 }}>{form.projectTitle || form.service || 'Website Development'}</span>
                    </div>
                  </div>
                  <div style={{ fontSize:9, color:'#0E73B9', fontWeight:800, borderBottom:'1px solid #0E73B9', paddingBottom:2 }}>
                    01 | PROJECT SCOPE & DELIVERABLES ({(form.scope || '').split(/\r?\n/).filter(Boolean).length} items)
                  </div>
                  {Array.isArray(form.seoDeliverables) && form.seoDeliverables.length > 0 && (
                    <div style={{ fontSize:9, color:'#0E73B9', fontWeight:800, borderBottom:'1px solid #0E73B9', paddingBottom:2 }}>
                      02 | SEO DELIVERABLES ({form.seoDeliverables.length} activities)
                    </div>
                  )}
                  <div style={{ fontSize:9, color:'#0E73B9', fontWeight:800, borderBottom:'1px solid #0E73B9', paddingBottom:2 }}>
                    03 | PRICING & COMMERCIAL TERMS
                  </div>
                  <div style={{ display:'flex', justifyContent:'space-between', fontSize:10, fontWeight:800, background:'#EBF3FB', padding:'5px 8px', borderRadius:4, color:'#0F3B68' }}>
                    <span>FINAL QUOTATION AMOUNT</span>
                    <span>LKR {total.toLocaleString('en-US')}</span>
                  </div>
                  <div style={{ fontSize:9, color:'#0E73B9', fontWeight:800, borderBottom:'1px solid #0E73B9', paddingBottom:2 }}>
                    04 | BANK DETAILS ({bankDetails?.bankName || DEFAULT_BANK_DETAILS.bankName})
                  </div>
                  <div style={{ fontSize:9, color:'#334155', lineHeight:1.4 }}>
                    <div><b>Bank:</b> {bankDetails?.bankName || DEFAULT_BANK_DETAILS.bankName} · <b>Branch:</b> {bankDetails?.branch || DEFAULT_BANK_DETAILS.branch}</div>
                    <div><b>Account No.:</b> {bankDetails?.accountNumber || DEFAULT_BANK_DETAILS.accountNumber} · <b>Name:</b> {bankDetails?.accountName || DEFAULT_BANK_DETAILS.accountName}</div>
                  </div>
                  <div style={{ fontSize:8.5, color:'#5F6C7D' }}>
                    05 | SERVICE PERIOD & CONDITIONS · 06 | ACCEPTANCE & SEAL
                  </div>
                  <ERPBtn variant="primary" onClick={() => saveQuotationProposalPdf(formPreview, bankDetails)} style={{ justifyContent:'center' }}>
                    <FileText size={13}/> Download 3-Page Proposal PDF
                  </ERPBtn>
                </div>
              ) : (
                <>
                  <QuotationLetterheadPreview quotation={formPreview} onOpen={() => setStudioOpen(true)} />
                  {editId && (editingQuote?.renderImage?.path || editingQuote?.renderImage?.blobUrl)
                    ? <SavedLetterheadCard info={editingQuote.renderImage} onEdit={() => setStudioOpen(true)}/>
                    : (
                      <div style={{ fontSize:10, color:C.muted, lineHeight:1.5 }}>
                        {editId
                          ? 'No saved letterhead image yet — open the studio and press “Save to quotation”.'
                          : 'Save the draft once, then the studio can keep its letterhead image on the quotation.'}
                      </div>
                    )}
                </>
              )}
              <div style={{ height:1, background:C.border }}/>
              {form.clientId && (
                <div style={{ display:'flex', gap:10, alignItems:'center' }}>
                  <ERPAvatar name={clientSel?.name || '?'} color={C.blue} size={32}/>
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontSize:12, fontWeight:700, color:C.text, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                      {clientSel?.name}
                    </div>
                    <div style={{ fontSize:10, color:C.muted, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                      {clientSel?.company}
                    </div>
                  </div>
                </div>
              )}
              {form.projectTitle && <div style={{ fontSize:11, color:C.cyan, fontWeight:600, wordBreak:'break-word' }}>{form.projectTitle}</div>}
              {form.service && <div style={{ fontSize:10, color:C.muted }}>Service: {form.service}{tplSel?.serviceCode ? ` · ${tplSel.serviceCode}` : ''}</div>}

              {form.customFields.filter(f => f.label.trim()).length > 0 && (
                <div style={{ display:'flex', flexDirection:'column', gap:3 }}>
                  {form.customFields.filter(f => f.label.trim()).map(f => (
                    <div key={f.id} style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:10.5 }}>
                      <span style={{ color:C.muted, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{f.label}</span>
                      <span style={{ color:C.subtle, fontWeight:600, flexShrink:0, textAlign:'right' }}>{f.value || '—'}</span>
                    </div>
                  ))}
                </div>
              )}

              {form.items.filter(i => i.label.trim() && toInt(i.amount) > 0).map(item => (
                <div key={item.id} style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:11, padding:'5px 0', borderBottom:'1px solid rgba(32,52,93,0.25)' }}>
                  <span style={{ color:C.muted, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{item.label}</span>
                  <span style={{ color:C.subtle, fontWeight:600, flexShrink:0 }}>LKR {toInt(item.amount).toLocaleString('en-US')}</span>
                </div>
              ))}

              {total > 0 && (
                <>
                  <div style={{ display:'flex', justifyContent:'space-between', padding:'8px 0', borderTop:`1px solid ${C.border}` }}>
                    <span style={{ fontSize:13, fontWeight:800, color:C.text }}>Total</span>
                    <span style={{ fontSize:18, fontWeight:900, color:C.text }}>LKR {total.toLocaleString('en-US')}</span>
                  </div>
                  {discountAmount > 0 && (
                    <div style={{ display:'flex', justifyContent:'space-between', marginTop:-6, fontSize:10, color:C.muted }}>
                      <span>Items {subtotal.toLocaleString('en-US')} · discount −{discountAmount.toLocaleString('en-US')}{form.discountMode === 'percent' ? ` (${discountRaw}%)` : ''}</span>
                    </div>
                  )}
                  <div style={{ display:'flex', justifyContent:'space-between', padding:'8px 12px', borderRadius:8,
                    background: form.advanceManual ? 'rgba(0,217,255,0.08)' : 'rgba(24,199,122,0.08)',
                    border:`1px solid ${form.advanceManual ? 'rgba(0,217,255,0.3)' : 'rgba(24,199,122,0.2)'}` }}>
                    <span style={{ fontSize:11, color:C.muted }}>
                      Advance {form.advanceManual ? '· set by hand' : `(${form.advancePct}%)`}
                      {form.advanceManual ? ` · ${form.advancePct}% would be ${autoAdvance.toLocaleString('en-US')}` : ''}
                    </span>
                    <span style={{ fontSize:13, fontWeight:800, color: form.advanceManual ? C.cyan : C.green }}>
                      LKR {advancePreview.toLocaleString('en-US')}
                    </span>
                  </div>
                </>
              )}

              {form.validUntil && <div style={{ fontSize:10, color:C.muted }}>⏰ Valid until: {fmtDate(form.validUntil)}</div>}
              {form.notes && (
                <div style={{ fontSize:11, color:C.muted, background:'rgba(10,24,56,0.5)', borderRadius:8, padding:'8px 10px', lineHeight:1.5 }}>📋 {form.notes}</div>
              )}
            </div>
          </ERPPanel>

          {/* ── Dedicated Client Signatures & Pending Admin Approvals Inbox ── */}
          {(pendingProofs.length > 0 || signedQuotes.length > 0) && (
            <ERPPanel style={{ borderColor: 'rgba(24,199,122,0.35)', background: 'linear-gradient(135deg, rgba(6,17,43,0.95), rgba(10,32,68,0.9))' }}>
              <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 900, color: C.text }}>
                      ✍️ Client E-Signatures & Pending Admin Approvals
                    </span>
                    {pendingProofs.length > 0 && (
                      <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: 'rgba(245,185,66,0.16)', color: C.amber, border: '1px solid rgba(245,185,66,0.4)' }}>
                        {pendingProofs.length} slip{pendingProofs.length > 1 ? 's' : ''} awaiting your approval
                      </span>
                    )}
                    {signedQuotes.length > 0 && (
                      <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: 'rgba(24,199,122,0.14)', color: C.green, border: '1px solid rgba(24,199,122,0.35)' }}>
                        {signedQuotes.length} signed
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 10.5, color: C.muted }}>
                    Nothing is recorded automatically — advance & invoices move only after Admin approval.
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 10 }}>
                  {pendingProofs.map(p => (
                    <div key={p.id} style={{
                      padding: '10px 12px', borderRadius: 12,
                      background: 'rgba(245,185,66,0.07)', border: '1px solid rgba(245,185,66,0.32)',
                      display: 'flex', flexDirection: 'column', gap: 8,
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 11.5, fontWeight: 800, color: C.text }}>
                            💳 {p.clientName || 'Client'} · <span style={{ color: C.amber }}>{formatLKR(p.amount)}</span>
                          </div>
                          <div style={{ fontSize: 10, color: C.cyan, fontFamily: 'monospace' }}>
                            {p.quotationNo || 'Quotation'} · Bank Transfer Slip
                          </div>
                        </div>
                        <PrivateFileLink file={{ name: p.fileName || 'Slip', path: p.filePath, url: p.fileUrl }} label="View Slip" style={{ color: C.cyan, fontSize: 10.5 }} />
                      </div>
                      {p.note && <div style={{ fontSize: 10.5, color: C.subtle }}>Ref: {p.note}</div>}
                      <div style={{ display: 'flex', gap: 6 }}>
                        <ERPBtn size="sm" variant="success" onClick={() => reviewProof(p, 'Verified', { openPaymentAfter: true })} style={{ flex: 1, justifyContent: 'center' }}>
                          <CheckCircle2 size={11} /> Approve & Record Advance
                        </ERPBtn>
                        <ERPBtn size="sm" variant="danger" onClick={() => reviewProof(p, 'Rejected')}>
                          <XCircle size={11} /> Reject
                        </ERPBtn>
                      </div>
                    </div>
                  ))}

                  {signedQuotes.map(sq => (
                    <div key={`sig-${sq.id}`} onClick={() => setSelected(sq.id)} style={{
                      padding: '10px 12px', borderRadius: 12, cursor: 'pointer',
                      background: 'rgba(24,199,122,0.07)', border: '1px solid rgba(24,199,122,0.3)',
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                    }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: C.green }}>
                          ✍️ Signed · {sq.quotationNo || sq.id}
                        </div>
                        <div style={{ fontSize: 11, color: C.text, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {sq.clientSignedBy || sq.clientName}
                        </div>
                        <div style={{ fontSize: 10, color: C.muted }}>
                          {sq.clientSignedAt ? fmtDate(sq.clientSignedAt) : 'Accepted'} · {formatLKR(sq.totalAmount)}
                        </div>
                      </div>
                      <img src={sq.clientSignatureDataUrl} alt="Signature"
                        style={{ height: 34, width: 'auto', maxWidth: 96, background: '#fff', borderRadius: 6, padding: '2px 6px', objectFit: 'contain', flexShrink: 0 }} />
                    </div>
                  ))}
                </div>
              </div>
            </ERPPanel>
          )}
        </div>
        </>
      )}

      {/* ═══════════════ LIST VIEW ═══════════════ */}
      {view === 'list' && (
        <>
          {/* Header + filters */}
          <ERPPanel>
            <div style={{ padding:'14px 18px', display:'flex', justifyContent:'space-between', alignItems:'center', gap:12, flexWrap:'wrap' }}>
              <div>
                <div style={{ fontSize:14, fontWeight:800, color:C.text }}>Quotations</div>
                <div style={{ fontSize:11, color:C.muted, marginTop:1 }}>
                  Payments and receipts are tracked inside each quotation
                </div>
              </div>
              <ERPBtn variant="primary" onClick={openCreate}><Plus size={14}/> New Quotation</ERPBtn>
            </div>
            <div style={{ display:'flex', gap:6, padding:'0 18px 14px', flexWrap:'wrap' }}>
              {FILTERS.map(f => (
                <button key={f} onClick={() => setFilter(f)}
                  style={{
                    padding:'5px 12px', borderRadius:20, fontSize:11, fontWeight:700, cursor:'pointer',
                    background: filter === f ? 'linear-gradient(135deg,#0066FF,#1787FF)' : 'rgba(10,24,56,0.8)',
                    color: filter === f ? '#fff' : C.muted,
                    border:`1px solid ${filter === f ? 'transparent' : C.border}`,
                  }}>
                  {f} ({counts[f]})
                </button>
              ))}
            </div>
          </ERPPanel>

          {/* ── Dedicated Client Signatures & Pending Admin Approvals Inbox ── */}
          {(pendingProofs.length > 0 || signedQuotes.length > 0) && (
            <ERPPanel style={{ borderColor: 'rgba(24,199,122,0.35)', background: 'linear-gradient(135deg, rgba(6,17,43,0.95), rgba(10,32,68,0.9))' }}>
              <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 900, color: C.text }}>
                      ✍️ Client E-Signatures & Pending Admin Approvals
                    </span>
                    {pendingProofs.length > 0 && (
                      <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: 'rgba(245,185,66,0.16)', color: C.amber, border: '1px solid rgba(245,185,66,0.4)' }}>
                        {pendingProofs.length} slip{pendingProofs.length > 1 ? 's' : ''} awaiting your approval
                      </span>
                    )}
                    {signedQuotes.length > 0 && (
                      <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: 'rgba(24,199,122,0.14)', color: C.green, border: '1px solid rgba(24,199,122,0.35)' }}>
                        {signedQuotes.length} signed
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 10.5, color: C.muted }}>
                    Nothing is recorded automatically — advance & invoices move only after Admin approval.
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 10 }}>
                  {pendingProofs.map(p => (
                    <div key={p.id} style={{
                      padding: '10px 12px', borderRadius: 12,
                      background: 'rgba(245,185,66,0.07)', border: '1px solid rgba(245,185,66,0.32)',
                      display: 'flex', flexDirection: 'column', gap: 8,
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 11.5, fontWeight: 800, color: C.text }}>
                            💳 {p.clientName || 'Client'} · <span style={{ color: C.amber }}>{formatLKR(p.amount)}</span>
                          </div>
                          <div style={{ fontSize: 10, color: C.cyan, fontFamily: 'monospace' }}>
                            {p.quotationNo || 'Quotation'} · Bank Transfer Slip
                          </div>
                        </div>
                        <PrivateFileLink file={{ name: p.fileName || 'Slip', path: p.filePath, url: p.fileUrl }} label="View Slip" style={{ color: C.cyan, fontSize: 10.5 }} />
                      </div>
                      {p.note && <div style={{ fontSize: 10.5, color: C.subtle }}>Ref: {p.note}</div>}
                      <div style={{ display: 'flex', gap: 6 }}>
                        <ERPBtn size="sm" variant="success" onClick={() => reviewProof(p, 'Verified', { openPaymentAfter: true })} style={{ flex: 1, justifyContent: 'center' }}>
                          <CheckCircle2 size={11} /> Approve & Record Advance
                        </ERPBtn>
                        <ERPBtn size="sm" variant="danger" onClick={() => reviewProof(p, 'Rejected')}>
                          <XCircle size={11} /> Reject
                        </ERPBtn>
                      </div>
                    </div>
                  ))}

                  {signedQuotes.map(sq => (
                    <div key={`sig-${sq.id}`} onClick={() => setSelected(sq.id)} style={{
                      padding: '10px 12px', borderRadius: 12, cursor: 'pointer',
                      background: 'rgba(24,199,122,0.07)', border: '1px solid rgba(24,199,122,0.3)',
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                    }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 800, color: C.green }}>
                          ✍️ Signed · {sq.quotationNo || sq.id}
                        </div>
                        <div style={{ fontSize: 11, color: C.text, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {sq.clientSignedBy || sq.clientName}
                        </div>
                        <div style={{ fontSize: 10, color: C.muted }}>
                          {sq.clientSignedAt ? fmtDate(sq.clientSignedAt) : 'Accepted'} · {formatLKR(sq.totalAmount)}
                        </div>
                      </div>
                      <img src={sq.clientSignatureDataUrl} alt="Signature"
                        style={{ height: 34, width: 'auto', maxWidth: 96, background: '#fff', borderRadius: 6, padding: '2px 6px', objectFit: 'contain', flexShrink: 0 }} />
                    </div>
                  ))}
                </div>
              </div>
            </ERPPanel>
          )}

          {!loaded ? (
            <div style={{ padding:'60px 0', display:'flex', justifyContent:'center' }}>
              <div style={{ width:32, height:32, borderRadius:'50%', border:`3px solid ${C.border}`, borderTopColor:C.blue,
                animation:'qtspin 0.8s linear infinite' }}/>
              <style>{`@keyframes qtspin{to{transform:rotate(360deg)}}`}</style>
            </div>
          ) : quotes.length === 0 ? (
            <ERPPanel>
              <ERPEmpty icon="🧾" title="No quotations yet"
                sub="Create your first quotation — pick a client, a service and a template, then send it."
                action={<ERPBtn variant="primary" onClick={openCreate}><Plus size={14}/> New Quotation</ERPBtn>}/>
            </ERPPanel>
          ) : (
            <div className="qt-split" style={{ display:'grid', gridTemplateColumns: sel ? 'minmax(0,1fr) 430px' : '1fr', gap:16, alignItems:'start' }}>

              {/* Cards — split Active vs Completed when viewing All */}
              {(() => {
                const renderQuoteCard = (q) => {
                  const bal = balanceOf(q);
                  return (
                    <ERPPanel key={q.id}
                      onClick={() => setSelected(selected === q.id ? null : q.id)}
                      style={{ cursor:'pointer', borderColor: selected === q.id ? C.borderHi : (q.status === 'Completed' ? 'rgba(24,199,122,0.3)' : C.border) }}>
                      <div style={{ padding:14, display:'flex', flexDirection:'column', gap:10 }}>
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8 }}>
                          <span style={{ fontSize:11, fontWeight:800, color:C.cyan }}>{q.quotationNo || q.id}</span>
                          <div style={{ display:'flex', alignItems:'center', gap:5 }}>
                            {q.clientSignatureDataUrl && (
                              <span style={{ fontSize:9, fontWeight:800, padding:'2px 7px', borderRadius:20, background:'rgba(24,199,122,0.14)', color:C.green, border:'1px solid rgba(24,199,122,0.35)' }}>
                                ✍️ Signed
                              </span>
                            )}
                            <ERPBadge status={q.status} label={STATUS_LABEL[q.status]}/>
                          </div>
                        </div>
                        <div style={{ display:'flex', gap:10, alignItems:'center', minWidth:0 }}>
                          <ERPAvatar name={q.clientName || '?'} color={C.blue} size={34}/>
                          <div style={{ minWidth:0 }}>
                            <div style={{ fontSize:12, fontWeight:700, color:C.text, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                              {q.clientName}
                            </div>
                            <div style={{ fontSize:10, color:C.muted, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                              {q.clientCompany}
                            </div>
                          </div>
                        </div>
                        <div style={{ minWidth:0 }}>
                          <div style={{ fontSize:12, fontWeight:600, color:C.subtle, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                            {q.projectTitle}
                          </div>
                          <div style={{ fontSize:10, color:C.muted }}>
                            {fmtAny(q.createdAt)}{q.validUntil ? ` · valid until ${fmtDate(q.validUntil)}` : ''}
                          </div>
                        </div>
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:8, flexWrap:'wrap' }}>
                          <span style={{ fontSize:15, fontWeight:900, color:C.text }}>{formatLKR(q.totalAmount)}</span>
                          <span style={{ fontSize:10, fontWeight:600, color: bal === 0 ? C.green : C.amber }}>
                            {bal === 0 ? 'Fully paid' : `Balance ${formatLKR(bal)}`}
                          </span>
                        </div>
                        <div style={{ display:'flex', gap:6, borderTop:`1px solid ${C.border}`, paddingTop:10, flexWrap:'wrap' }}
                          onClick={e => e.stopPropagation()}>
                          <ERPBtn size="sm" variant="secondary" onClick={() => setSelected(q.id)}><Eye size={12}/> View</ERPBtn>
                          {q.status === 'Draft' && <ERPBtn size="sm" variant="primary" onClick={() => handleSend(q.id)}><Send size={12}/> Send</ERPBtn>}
                          {canPay(q) && <ERPBtn size="sm" variant="success" onClick={() => openPay(q)}><CreditCard size={12}/> Payment</ERPBtn>}
                          {canEdit(q) && <ERPBtn size="sm" variant="ghost" onClick={() => openEdit(q)} title="Edit"><Edit2 size={12}/></ERPBtn>}
                          <ERPBtn size="sm" variant="ghost" onClick={() => handleDuplicate(q)} title="Duplicate"><Copy size={12}/></ERPBtn>
                          <ERPBtn size="sm" variant="ghost" onClick={() => askDelete(q)} title="Delete"><Trash2 size={12}/></ERPBtn>
                        </div>
                      </div>
                    </ERPPanel>
                  );
                };

                const activeList = filter === 'All' ? filtered.filter(q => q.status !== 'Completed') : filtered;
                const completedList = filter === 'All' ? filtered.filter(q => q.status === 'Completed') : [];

                return (
                  <div style={{ display:'flex', flexDirection:'column', gap:18, minWidth:0 }}>
                    {filtered.length === 0 ? (
                      <ERPPanel>
                        <ERPEmpty icon="🔍" title={`No ${filter} quotations`} sub="Try a different status filter."/>
                      </ERPPanel>
                    ) : (
                      <>
                        {activeList.length > 0 && (
                          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(290px,1fr))', gap:12, minWidth:0 }}>
                            {activeList.map(renderQuoteCard)}
                          </div>
                        )}
                        {completedList.length > 0 && (
                          <div style={{ display:'flex', flexDirection:'column', gap:10, paddingTop: activeList.length ? 8 : 0, borderTop: activeList.length ? `1px solid ${C.border}` : 'none' }}>
                            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                              <span style={{ fontSize:12, fontWeight:800, color:C.green }}>✅ Completed / Fully Paid Quotations</span>
                              <span style={{ fontSize:10, fontWeight:800, padding:'2px 9px', borderRadius:99, background:'rgba(24,199,122,0.14)', color:C.green, border:'1px solid rgba(24,199,122,0.35)' }}>
                                {completedList.length}
                              </span>
                            </div>
                            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(290px,1fr))', gap:12, minWidth:0 }}>
                              {completedList.map(renderQuoteCard)}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })()}

              {/* Detail panel */}
              {sel && (
                <>
                <div className="qt-sheet-backdrop" onClick={() => setSelected(null)}/>
                <ERPPanel className="qt-sticky qt-detail-sheet" style={{ position:'sticky', top:0 }}>
                  <div className="qt-sheet-grip"><span/></div>
                  <div style={{ padding:'14px 18px', borderBottom:`1px solid ${C.border}`, display:'flex', justifyContent:'space-between', alignItems:'center', gap:8 }}>
                    <div style={{ minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:800, color:C.text }}>{sel.quotationNo || sel.id}</div>
                      <div style={{ fontSize:10, color:C.muted, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                        {sel.clientName}{sel.clientCompany ? ` — ${sel.clientCompany}` : ''}
                      </div>
                    </div>
                    <div style={{ display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
                      <ERPBadge status={sel.status} label={STATUS_LABEL[sel.status]}/>
                      <button onClick={() => setSelected(null)}
                        style={{ background:'none', border:'none', color:C.muted, cursor:'pointer', padding:2 }}>✕</button>
                    </div>
                  </div>

                  <div className="qt-detail-body" style={{ padding:18, display:'flex', flexDirection:'column', gap:14, maxHeight:'70vh', overflowY:'auto' }}>

                    {/* Meta */}
                    <div style={{ fontSize:11, color:C.subtle, lineHeight:1.7 }}>
                      <div><span style={{ color:C.muted }}>Project:</span> {sel.projectTitle}</div>
                      {sel.service && <div><span style={{ color:C.muted }}>Service:</span> {sel.service}{sel.templateCode ? ` (${sel.templateCode})` : ''}</div>}
                      <div><span style={{ color:C.muted }}>Created:</span> {fmtAny(sel.createdAt)}</div>
                      {sel.validUntil && <div><span style={{ color:C.muted }}>Valid until:</span> {fmtDate(sel.validUntil)}</div>}
                    </div>

                    {/* Money boxes */}
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(85px,1fr))', gap:8 }}>
                      {[
                        { label:'Total',                          value:toInt(sel.totalAmount),   color:C.text },
                        { label: isManualAdvance(sel) ? 'Advance · set' : `Advance (${toInt(sel.advancePct)}%)`,
                          value:advanceOf(sel), color:C.cyan },
                        { label:'Paid',                           value:selPaid,                  color:C.green },
                        { label:'Balance',                        value:selBalance,               color:selBalance === 0 ? C.green : C.amber },
                      ].map(b => (
                        <div key={b.label} style={{
                          padding:'8px 10px', borderRadius:10, background:'rgba(10,24,56,0.8)',
                          border:`1px solid ${b.label === 'Balance' && isManualBalance(sel) ? 'rgba(245,185,66,0.5)' : C.border}`,
                        }}>
                          <div style={{ fontSize:9, color:C.muted, textTransform:'uppercase', letterSpacing:'0.5px' }}>
                            {b.label}{b.label === 'Balance' && isManualBalance(sel) ? ' · manual' : ''}
                          </div>
                          <div style={{ fontSize:12, fontWeight:900, color:b.color, marginTop:2 }}>{b.value.toLocaleString('en-US')}</div>
                        </div>
                      ))}
                    </div>
                    {isManualAdvance(sel) && (
                      <div style={{ fontSize:9.5, color:C.cyan, marginTop:-6 }}>
                        Advance set by hand · {toInt(sel.advancePct)}% would be {formatLKR(autoAdvanceOf(sel))}
                      </div>
                    )}
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, marginTop:-6 }}>
                      <span style={{ fontSize:9.5, color:C.muted, lineHeight:1.4 }}>
                        {isManualBalance(sel)
                          ? `Set by hand${sel.balanceSetBy ? ` (${formatAdminName(sel.balanceSetBy)})` : ''} · total ${formatLKR(sel.totalAmount)} · paid ${formatLKR(selPaid)}`
                          : `Automatic · total ${formatLKR(sel.totalAmount)} − paid ${formatLKR(selPaid)}`}
                      </span>
                      <button onClick={openBalance} style={{
                        display:'flex', alignItems:'center', gap:4, cursor:'pointer', flexShrink:0,
                        background:'rgba(245,185,66,0.1)', border:'1px solid rgba(245,185,66,0.3)',
                        color:C.amber, borderRadius:7, padding:'3px 8px', fontSize:10, fontWeight:700,
                      }}>
                        <Edit2 size={10}/> Adjust balance
                      </button>
                    </div>

                    {/* Description & scope */}
                    {sel.description && <div style={{ fontSize:11, color:C.subtle, lineHeight:1.6 }}>{sel.description}</div>}
                    {sel.scope && (
                      <div>
                        <div style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px', marginBottom:4 }}>Scope</div>
                        {String(sel.scope).split('\n').filter(Boolean).map((s, i) => (
                          <div key={i} style={{ fontSize:11, color:C.subtle, display:'flex', gap:6 }}>
                            <span style={{ color:C.cyan }}>•</span> {s}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Custom fields */}
                    {(sel.customFields || []).length > 0 && (
                      <div>
                        <div style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px', marginBottom:4 }}>Custom Fields</div>
                        {sel.customFields.map(f => (
                          <div key={f.id} style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:11, padding:'3px 0' }}>
                            <span style={{ color:C.muted, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{f.label}</span>
                            <span style={{ color:C.subtle, fontWeight:600, flexShrink:0, textAlign:'right' }}>{f.value || '—'}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Breakdown */}
                    <div>
                      <div style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px', marginBottom:4 }}>Breakdown</div>
                      {(sel.items || []).map(it => (
                        <div key={it.id} style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:11, padding:'4px 0' }}>
                          <span style={{ color:C.muted, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{it.label}</span>
                          <span style={{ color:C.subtle, fontWeight:600, flexShrink:0 }}>{formatLKR(it.amount)}</span>
                        </div>
                      ))}
                      {discountOf(sel) > 0 && (
                        <>
                          <div style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:10.5, padding:'4px 0', borderTop:`1px dashed ${C.border}` }}>
                            <span style={{ color:C.muted }}>Items subtotal</span>
                            <span style={{ color:C.subtle, fontWeight:600 }}>{formatLKR(subtotalOf(sel))}</span>
                          </div>
                          <div style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:10.5, padding:'2px 0' }}>
                            <span style={{ color:C.amber }}>
                              Discount{sel.discountMode === 'percent' ? ` (${toInt(sel.discountValue)}%)` : ''}
                            </span>
                            <span style={{ color:C.amber, fontWeight:700 }}>− {formatLKR(discountOf(sel))}</span>
                          </div>
                          <div style={{ display:'flex', justifyContent:'space-between', gap:8, fontSize:11, padding:'4px 0' }}>
                            <span style={{ color:C.text, fontWeight:700 }}>Total payable</span>
                            <span style={{ color:C.text, fontWeight:800 }}>{formatLKR(sel.totalAmount)}</span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Advance payment receipt photos uploaded by the client */}
                    {proofs.length > 0 && (
                      <div>
                        <div style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px', marginBottom:4 }}>
                          Client Receipt Uploads ({proofs.filter(p => p.status === 'New').length ? `${proofs.filter(p => p.status === 'New').length} to review` : proofs.length})
                        </div>
                        {proofs.map(p => (
                          <div key={p.id} style={{ padding:'8px 10px', borderRadius:9, background:'rgba(10,24,56,0.8)',
                            border:`1px solid ${p.status==='Verified' ? 'rgba(24,199,122,0.35)' : p.status==='Rejected' ? 'rgba(240,90,103,0.35)' : 'rgba(245,158,11,0.35)'}`, marginBottom:6 }}>
                            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8 }}>
                              <div style={{ fontSize:11, fontWeight:700, color:C.text }}>
                                {formatLKR(p.amount)}
                                {p.status==='New'     && <span style={{ color:'#D97706', fontSize:9, fontWeight:800, marginLeft:6 }}>• PENDING REVIEW</span>}
                                {p.status==='Verified'&& <span style={{ color:C.green,  fontSize:9, fontWeight:800, marginLeft:6 }}>• VERIFIED ✓</span>}
                                {p.status==='Rejected'&& <span style={{ color:C.red,    fontSize:9, fontWeight:800, marginLeft:6 }}>• REJECTED</span>}
                              </div>
                              {(p.filePath || p.fileUrl) && (
                                <PrivateFileLink file={{ name: p.fileName, path: p.filePath, url: p.fileUrl }}
                                  label="Photo" iconSize={11}
                                  style={{ color: C.cyan, flexShrink: 0 }}/>
                              )}
                            </div>
                            <div style={{ fontSize:9, color:C.muted, marginTop:2 }}>
                              {p.fileName}
                              {p.note ? ` · Note: ${p.note}` : ''}
                              {p.reviewNote && p.status==='Rejected' ? ` · Rejected: ${p.reviewNote}` : ''}
                            </div>
                            {p.status==='New' && (
                              <div style={{ display:'flex', gap:6, marginTop:6 }}>
                                <ERPBtn size="sm" variant="success" onClick={() => reviewProof(p, 'Verified')}><CheckCircle2 size={11}/> Verify</ERPBtn>
                                <ERPBtn size="sm" variant="danger"  onClick={() => reviewProof(p, 'Rejected')}><XCircle size={11}/> Reject</ERPBtn>
                              </div>
                            )}
                            {p.status==='Verified' && (
                              <div style={{ fontSize:9, color:C.green, marginTop:4 }}>Verified — record the advance payment below, then assign staff.</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {sel.clientSignatureDataUrl && (
                      <div style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
                        padding: '10px 12px', borderRadius: 11,
                        background: 'rgba(24,199,122,0.08)', border: '1px solid rgba(24,199,122,0.3)',
                      }}>
                        <div>
                          <div style={{ fontSize: 10.5, fontWeight: 800, color: C.green }}>
                            ✍️ Client E-Signature
                          </div>
                          <div style={{ fontSize: 11, color: C.text, fontWeight: 700, marginTop: 2 }}>
                            {sel.clientSignedBy || sel.clientName || 'Client'}
                            {sel.clientSignedTitle ? ` · ${sel.clientSignedTitle}` : ''}
                          </div>
                          {sel.clientSignedAt && (
                            <div style={{ fontSize: 9.5, color: C.muted }}>
                              Signed: {fmtDate(sel.clientSignedAt)}
                            </div>
                          )}
                        </div>
                        <img src={sel.clientSignatureDataUrl} alt="Client signature"
                          style={{ height: 42, width: 'auto', maxWidth: 150, background: '#fff', borderRadius: 7, padding: '3px 8px', objectFit: 'contain' }} />
                      </div>
                    )}

                    {/* Payment history */}
                    <div>
                      <div style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px', marginBottom:4 }}>
                        Payment History ({payments.length})
                      </div>
                      {payments.length === 0 ? (
                        <div style={{ fontSize:11, color:C.muted, padding:'8px 0' }}>No payments recorded yet.</div>
                      ) : payments.map(p => (
                        <div key={p.id} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8,
                          padding:'7px 10px', borderRadius:9, background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, marginBottom:6 }}>
                          <div style={{ minWidth:0 }}>
                            <div style={{ fontSize:11, fontWeight:700, color:C.text, display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
                              {formatLKR(p.amount)} <span style={{ color:C.muted, fontWeight:600 }}>· {p.method}</span>
                              {p.kind && (
                                <span style={{
                                  fontSize:8.5, fontWeight:800, padding:'1px 5px', borderRadius:4,
                                  background: p.kind === 'Advance' ? 'rgba(0,217,255,0.12)' : p.kind === 'Final' ? 'rgba(24,199,122,0.12)' : 'rgba(139,92,246,0.14)',
                                  color: p.kind === 'Advance' ? C.cyan : p.kind === 'Final' ? C.green : C.violet,
                                  border: `1px solid ${p.kind === 'Advance' ? 'rgba(0,217,255,0.3)' : p.kind === 'Final' ? 'rgba(24,199,122,0.3)' : 'rgba(139,92,246,0.3)'}`,
                                }}>{p.kind === 'Final' ? 'Final' : p.kind}</span>
                              )}
                            </div>
                            <div style={{ fontSize:9, color:C.muted }}>
                              {fmtDate(p.date)}{p.receiptNo ? ` · ${p.receiptNo}` : ''}{p.reference ? ` · ${p.reference}` : ''}
                            </div>
                            <div style={{ fontSize:9, color:C.muted }}>
                              {p.recordedBy ? `Recorded by ${formatAdminName(p.recordedBy)}` : ''}
                              {p.balanceAfter != null && p.balanceAfter !== '' ? ` · balance left ${formatLKR(p.balanceAfter)}` : ''}
                              {p.invoiceNo ? ` · invoice ${p.invoiceNo}` : ''}
                            </div>
                          </div>
                          <ERPBtn size="sm" variant="secondary" onClick={() => setReceipt(p)}>
                            <ReceiptIcon size={11}/> Receipt
                          </ERPBtn>
                        </div>
                      ))}
                    </div>

                    {/* Money history — every payment + every manual balance change */}
                    <div>
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:4 }}>
                        <div style={{ fontSize:10, fontWeight:700, color:C.muted, textTransform:'uppercase', letterSpacing:'0.6px' }}>
                          Money History ({(sel.moneyLog || []).length})
                        </div>
                        {(sel.moneyLog || []).length > 0 && (
                          <button onClick={() => setLogOpen(v => !v)} style={{ background:'none', border:'none', color:C.cyan, fontSize:10, cursor:'pointer', fontWeight:700 }}>
                            {logOpen ? 'Hide' : 'Show'}
                          </button>
                        )}
                      </div>
                      {(sel.moneyLog || []).length === 0 ? (
                        <div style={{ fontSize:11, color:C.muted, padding:'4px 0' }}>No money movements logged yet.</div>
                      ) : logOpen && (
                        <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                          {[...(sel.moneyLog || [])].reverse().map((h, i) => (
                            <div key={i} style={{ display:'flex', gap:8, fontSize:9.5, lineHeight:1.45,
                              padding:'5px 8px', borderRadius:7, background:'rgba(10,24,56,0.6)', border:`1px solid ${C.border}30` }}>
                              <span style={{ color:C.cyan, flexShrink:0, fontVariantNumeric:'tabular-nums' }}>{fmtStamp(h.at)}</span>
                              <span style={{ color:C.subtle, flex:1 }}>{h.text}</span>
                              {h.by && <span style={{ color:C.muted, flexShrink:0 }}>{formatAdminName(h.by)}</span>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Terms & notes */}
                    {sel.paymentTerms && <div style={{ fontSize:10, color:C.muted }}>💰 {sel.paymentTerms}</div>}
                    {sel.terms &&       <div style={{ fontSize:10, color:C.muted }}>📑 {sel.terms}</div>}
                    {sel.notes &&       <div style={{ fontSize:10, color:C.muted }}>📝 {sel.notes}</div>}

                    {/* Saved letterhead image (from the Image Studio).
                        Read through the SDK from its Storage path — the
                        quotation doc never carries a shareable public URL. */}
                    {(sel.renderImage?.path || sel.renderImage?.blobUrl) && (
                      <SavedLetterheadCard info={sel.renderImage} onEdit={() => setStudioOpen(true)} />
                    )}

                    {/* Actions */}
                    <div style={{ display:'flex', flexDirection:'column', gap:8, borderTop:`1px solid ${C.border}`, paddingTop:12 }}>
                      {sel.status === 'Advance Paid' && (
                        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, flexWrap:'wrap',
                          padding:'9px 12px', borderRadius:10, background:'rgba(24,199,122,0.08)', border:'1px solid rgba(24,199,122,0.25)' }}>
                          <span style={{ fontSize:11, color:C.green, fontWeight:600, flex:1, minWidth:140 }}>
                            ✅ Advance recorded — assign staff to start the work.
                          </span>
                          <ERPBtn size="sm" variant="primary" onClick={() => navigate('/erp/staff?tab=work')}>Assign Staff</ERPBtn>
                        </div>
                      )}
                      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                        {sel.status === 'Draft' && (
                          <ERPBtn size="sm" variant="primary" onClick={() => handleSend(sel.id)}><Send size={12}/> Send to Client</ERPBtn>
                        )}
                        {sel.status === 'Sent' && (
                          <ERPBtn size="sm" variant="success" onClick={() => handleAccept(sel.id)}><CheckCircle2 size={12}/> Mark Accepted</ERPBtn>
                        )}
                        {sel.status === 'Advance Paid' && (
                          <ERPBtn size="sm" variant="secondary" onClick={() => handleStartWork(sel.id)}><Play size={12}/> Start Work</ERPBtn>
                        )}
                        {canPay(sel) && (
                          <ERPBtn size="sm" variant="success" onClick={() => openPay(sel)}><CreditCard size={12}/> Record Payment</ERPBtn>
                        )}
                        <ERPBtn size="sm" variant="secondary" onClick={() => saveQuotationProposalPdf(sel, bankDetails)} title="Download 3-page formal proposal PDF">
                          <FileText size={12}/> Proposal PDF
                        </ERPBtn>
                        <ERPBtn size="sm" variant="secondary" onClick={() => setStudioOpen(true)} title="Build an editable image / PDF of this quotation">
                          <ImageIcon size={12}/> Image / PDF
                        </ERPBtn>
                        {sel.renderImage?.path && ['Sent','Accepted','Advance Paid','In Progress'].includes(sel.status) && (
                          <ERPBtn size="sm" variant="secondary" onClick={() => handleResendImage(sel.id)}
                            title="Push the saved / edited letterhead to the client portal again">
                            <Send size={12}/> Re-send to Client
                          </ERPBtn>
                        )}
                        {selClient?.phone && ['Sent', 'Accepted'].includes(sel.status) && (
                          <a href={waLink(selClient.phone, quotationWhatsApp())} target="_blank" rel="noopener noreferrer"
                            style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, textDecoration:'none',
                              padding:'7px 12px', borderRadius:8, background:'linear-gradient(135deg,#25D366,#128C7E)',
                              color:'#fff', fontWeight:700, fontSize:11 }}>
                            <MessageSquare size={12}/> WhatsApp
                          </a>
                        )}
                      </div>
                      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                        {canEdit(sel) && <ERPBtn size="sm" variant="ghost" onClick={() => openEdit(sel)}><Edit2 size={12}/> Edit</ERPBtn>}
                        <ERPBtn size="sm" variant="ghost" onClick={() => handleDuplicate(sel)}><Copy size={12}/> Duplicate</ERPBtn>
                        <ERPBtn size="sm" variant="danger"  onClick={() => askDelete(sel)}><Trash2 size={12}/> Delete</ERPBtn>
                      </div>
                      {toInt(sel.paidTotal) > 0 && (
                        <div style={{ fontSize:10, color:C.amber, display:'flex', alignItems:'center', gap:5 }}>
                          <AlertTriangle size={11}/> Editing is locked because payments have been recorded.
                        </div>
                      )}
                    </div>
                  </div>
                </ERPPanel>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* ═══════════════ PAYMENT MODAL ═══════════════ */}
      <ERPModal isOpen={payOpen} onClose={() => !payBusy && setPayOpen(false)} title={`Record Payment — ${sel?.quotationNo || ''}`} width={480}>
        {sel && (
          <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8 }}>
              {[
                { label:'Total',   value:toInt(sel.totalAmount), color:C.text },
                { label:'Paid',    value:selPaid,                color:C.green },
                { label:'Balance', value:selBalance,             color:selBalance === 0 ? C.green : C.amber },
              ].map(b => (
                <div key={b.label} style={{ padding:'8px 10px', borderRadius:10, background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}` }}>
                  <div style={{ fontSize:9, color:C.muted, textTransform:'uppercase', letterSpacing:'0.5px' }}>{b.label}</div>
                  <div style={{ fontSize:13, fontWeight:900, color:b.color }}>{b.value.toLocaleString('en-US')}</div>
                </div>
              ))}
            </div>

            <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap', fontSize:10.5, color:C.muted,
              padding:'7px 10px', borderRadius:9, background:'rgba(0,102,255,0.06)', border:'1px solid rgba(0,102,255,0.2)' }}>
              <span>Recorded as</span>
              <strong style={{ color:C.cyan }}>{KIND_LABEL[paymentKindOf(sel, toInt(payForm.amount))]}</strong>
              <span>· by {adminName}</span>
            </div>

            {payError && (
              <div style={{ display:'flex', alignItems:'center', gap:8, padding:'9px 12px', borderRadius:9,
                background:'rgba(240,90,103,0.1)', border:'1px solid rgba(240,90,103,0.35)', color:C.red, fontSize:11 }}>
                <AlertTriangle size={13}/> {payError}
              </div>
            )}

            <ERPInput label={`Amount (LKR) — balance due ${formatLKR(selBalance)}`} value={payForm.amount} type="number" required
              onChange={e => setPayForm(p => ({ ...p, amount:e.target.value }))} placeholder="0"/>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))', gap:12 }}>
              <ERPInput label="Payment Date" value={payForm.date} type="date"
                onChange={e => setPayForm(p => ({ ...p, date:e.target.value }))}/>
              <ERPSelect label="Method" value={payForm.method}
                onChange={e => setPayForm(p => ({ ...p, method:e.target.value }))}
                options={PAYMENT_METHODS.map(m => ({ value:m, label:m }))}/>
            </div>
            <ERPInput label="Reference" value={payForm.reference}
              onChange={e => setPayForm(p => ({ ...p, reference:e.target.value }))}
              placeholder="e.g. cheque no / bank slip ref"/>
            <ERPTextarea label="Notes" value={payForm.notes} rows={2}
              onChange={e => setPayForm(p => ({ ...p, notes:e.target.value }))}
              placeholder="Optional note..."/>
            <div style={{ fontSize:10, color:C.muted, lineHeight:1.5 }}>
              A receipt with a unique number is generated automatically for every payment.
              The payment is also parked in the Invoices module as a paid invoice, so the
              advance shows up there without a second entry.
            </div>
            <div style={{ display:'flex', gap:10 }}>
              <ERPBtn variant="secondary" onClick={() => setPayOpen(false)} disabled={payBusy} style={{ flex:1, justifyContent:'center' }}>Cancel</ERPBtn>
              <ERPBtn variant="primary" onClick={handlePaySave} disabled={payBusy} style={{ flex:1, justifyContent:'center' }}>
                {payBusy ? 'Saving...' : 'Save Payment & Receipt'}
              </ERPBtn>
            </div>
          </div>
        )}
      </ERPModal>

      {/* ═══════════════ BALANCE (MANUAL) MODAL ═══════════════ */}
      <ERPModal isOpen={balOpen} onClose={() => !balBusy && setBalOpen(false)} title={`Balance Due — ${sel?.quotationNo || ''}`} width={480}>
        {sel && (
          <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8 }}>
              {[
                { label:'Total',     value:toInt(sel.totalAmount), color:C.text },
                { label:'Paid',      value:selPaid,                color:C.green },
                { label:'Auto',      value:autoBalanceOf(sel),     color:C.cyan },
              ].map(b => (
                <div key={b.label} style={{ padding:'8px 10px', borderRadius:10, background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}` }}>
                  <div style={{ fontSize:9, color:C.muted, textTransform:'uppercase', letterSpacing:'0.5px' }}>{b.label}</div>
                  <div style={{ fontSize:13, fontWeight:900, color:b.color }}>{b.value.toLocaleString('en-US')}</div>
                </div>
              ))}
            </div>

            <div style={{ fontSize:11, color:C.muted, lineHeight:1.55 }}>
              Set what the client still owes by hand — for a discount, cash paid outside
              the system, or an amount carried forward. The quotation keeps this value
              until you clear it. Every change is appended to Money History.
            </div>

            <ERPInput
              label="Balance due (LKR)"
              type="number"
              value={balValue}
              onChange={e => setBalValue(e.target.value)}
              placeholder="0"
              required
            />
            <ERPInput
              label="Reason (kept in history)"
              value={balReason}
              onChange={e => setBalReason(e.target.value)}
              placeholder="e.g. LKR 5,000 goodwill discount approved by owner"
            />

            {isManualBalance(sel) && (
              <div style={{ fontSize:10, color:C.amber, lineHeight:1.5 }}>
                Currently pinned at {formatLKR(balanceOf(sel))}{sel.balanceSetBy ? ` by ${formatAdminName(sel.balanceSetBy)}` : ''} —
                the automatic figure would be {formatLKR(autoBalanceOf(sel))}.
              </div>
            )}

            {balError && (
              <div style={{ display:'flex', alignItems:'center', gap:8, padding:'9px 12px', borderRadius:9,
                background:'rgba(240,90,103,0.1)', border:'1px solid rgba(240,90,103,0.35)', color:C.red, fontSize:11 }}>
                <AlertTriangle size={13}/> {balError}
              </div>
            )}

            <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
              <ERPBtn variant="secondary" onClick={() => setBalOpen(false)} disabled={balBusy} style={{ flex:1, justifyContent:'center' }}>Cancel</ERPBtn>
              {isManualBalance(sel) && (
                <ERPBtn variant="secondary" onClick={handleBalanceReset} disabled={balBusy} style={{ flex:1, justifyContent:'center' }}>
                  <RotateCcw size={12}/> Automatic
                </ERPBtn>
              )}
              <ERPBtn variant="primary" onClick={handleBalanceSave} disabled={balBusy} style={{ flex:1, justifyContent:'center' }}>
                {balBusy ? 'Saving...' : 'Save Balance'}
              </ERPBtn>
            </div>
          </div>
        )}
      </ERPModal>

      {/* ═══════════════ DELETE CONFIRM ═══════════════ */}
      <ERPModal isOpen={!!delConfirm} onClose={() => setDelConfirm(null)} title="Delete Quotation" width={440}>
        {delConfirm && (
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            <div style={{ fontSize:12, color:C.muted, lineHeight:1.6 }}>
              Delete quotation <b style={{ color:C.text }}>{delConfirm.row.quotationNo || delConfirm.row.id}</b> for{' '}
              <b style={{ color:C.text }}>{delConfirm.row.clientName}</b>? This cannot be undone.
            </div>
            {delConfirm.hadPayments && (
              <div style={{ display:'flex', gap:8, alignItems:'flex-start', padding:'10px 12px', borderRadius:10,
                background:'rgba(245,185,66,0.10)', border:'1px solid rgba(245,185,66,0.35)', color:C.amber,
                fontSize:11, lineHeight:1.55 }}>
                <AlertTriangle size={14} style={{ flexShrink:0, marginTop:1 }} />
                <span>
                  {formatLKR(delConfirm.row.paidTotal)} already paid. The saved receipt and paid invoice
                  stay in Invoice Centre — only this quotation is removed.
                </span>
              </div>
            )}
            <div style={{ display:'flex', gap:10 }}>
              <ERPBtn variant="secondary" onClick={() => setDelConfirm(null)} style={{ flex:1, justifyContent:'center' }}>Cancel</ERPBtn>
              <ERPBtn variant="danger" onClick={handleDelete} style={{ flex:1, justifyContent:'center' }}>
                <Trash2 size={13}/> Delete
              </ERPBtn>
            </div>
          </div>
        )}
      </ERPModal>

      {/* ═══════════════ RECEIPT MODAL ═══════════════ */}
      <ERPModal isOpen={!!receipt} onClose={() => setReceipt(null)} title={`Receipt ${receipt?.receiptNo || ''}`} width={560}>
        {receipt && (
          <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
            {/* Light document body (this exact block is what prints) */}
            <div className="receipt-print" style={{
              background:'#ffffff', color:'#111827', borderRadius:12, padding:'26px 28px',
              fontFamily:'Georgia, "Times New Roman", serif',
            }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:12, flexWrap:'wrap' }}>
                <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                  <img src={company.logos.lightMode || company.logos.darkMode} alt={company.fullName}
                    style={{ height:44, width:'auto', objectFit:'contain' }}
                    onError={e => { e.currentTarget.style.display = 'none'; }}/>
                  <div>
                    <div style={{ fontSize:15, fontWeight:800, color:'#0b1f3a' }}>{company.fullName}</div>
                    <div style={{ fontSize:9, color:'#4b5563', maxWidth:230, lineHeight:1.5 }}>
                      {company.contact.address}<br/>
                      {company.contact.phone} · {company.contact.email}
                    </div>
                  </div>
                </div>
                <div style={{ textAlign:'right' }}>
                  <div style={{ fontSize:16, fontWeight:900, color:'#0b1f3a', letterSpacing:1 }}>PAYMENT RECEIPT</div>
                  <div style={{ fontSize:11, color:'#374151', marginTop:2 }}>{receipt.receiptNo}</div>
                </div>
              </div>

              <div style={{ height:2, background:'linear-gradient(90deg,#0b1f3a,#0066FF)', margin:'14px 0', borderRadius:2 }}/>

              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'8px 18px', fontSize:11 }}>
                <div><span style={{ color:'#6b7280' }}>Received from:</span></div>
                <div style={{ fontWeight:700 }}>
                  {receipt.clientName}{receipt.clientCompany ? `, ${receipt.clientCompany}` : ''}
                </div>
                <div><span style={{ color:'#6b7280' }}>Quotation No:</span></div>
                <div style={{ fontWeight:700 }}>{receipt.quotationNo || '—'}</div>
                <div><span style={{ color:'#6b7280' }}>Payment date:</span></div>
                <div style={{ fontWeight:700 }}>{fmtDate(receipt.date)}</div>
                <div><span style={{ color:'#6b7280' }}>Payment method:</span></div>
                <div style={{ fontWeight:700 }}>{receipt.method}</div>
                {receipt.kind && (
                  <>
                    <div><span style={{ color:'#6b7280' }}>Payment type:</span></div>
                    <div style={{ fontWeight:700 }}>{KIND_LABEL[receipt.kind] || receipt.kind}</div>
                  </>
                )}
                {receipt.invoiceNo && (
                  <>
                    <div><span style={{ color:'#6b7280' }}>Invoice No:</span></div>
                    <div style={{ fontWeight:700 }}>{receipt.invoiceNo}</div>
                  </>
                )}
                {receipt.recordedBy && (
                  <>
                    <div><span style={{ color:'#6b7280' }}>Recorded by:</span></div>
                    <div style={{ fontWeight:700 }}>{formatAdminName(receipt.recordedBy)}</div>
                  </>
                )}
                {receipt.reference && (
                  <>
                    <div><span style={{ color:'#6b7280' }}>Reference:</span></div>
                    <div style={{ fontWeight:700 }}>{receipt.reference}</div>
                  </>
                )}
                {receipt.notes && (
                  <>
                    <div><span style={{ color:'#6b7280' }}>Notes:</span></div>
                    <div>{receipt.notes}</div>
                  </>
                )}
              </div>

              <div style={{ marginTop:16, padding:'12px 16px', borderRadius:10, background:'#eff6ff', border:'1px solid #bfdbfe',
                display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:8 }}>
                <span style={{ fontSize:11, color:'#374151', fontWeight:700, textTransform:'uppercase', letterSpacing:1 }}>
                  Amount Received
                </span>
                <span style={{ fontSize:20, fontWeight:900, color:'#0b1f3a' }}>{formatLKR(receipt.amount)}</span>
              </div>

              <div style={{ marginTop:16, paddingTop:10, borderTop:'1px solid #e5e7eb', display:'flex', justifyContent:'space-between', fontSize:9, color:'#6b7280', flexWrap:'wrap', gap:6 }}>
                <span>Thank you for your business — {company.fullName}</span>
                <span>Issued {fmtAny(receipt.createdAt)}</span>
              </div>
            </div>

            <div style={{ display:'flex', gap:10 }}>
              <ERPBtn variant="secondary" onClick={() => setReceipt(null)} style={{ flex:1, justifyContent:'center' }}>Close</ERPBtn>
              {receiptClient?.phone && (
                <a href={waLink(receiptClient.phone, receiptWhatsApp())} target="_blank" rel="noopener noreferrer"
                  style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:8, textDecoration:'none',
                    padding:'10px', borderRadius:10, background:'linear-gradient(135deg,#25D366,#128C7E)',
                    color:'#fff', fontWeight:700, fontSize:12 }}>
                  <MessageSquare size={13}/> Send via WhatsApp
                </a>
              )}
              <ERPBtn variant="primary" onClick={() => window.print()} style={{ flex:1, justifyContent:'center' }}>
                <Printer size={13}/> Print / Save PDF
              </ERPBtn>
            </div>
            <div style={{ fontSize:10, color:C.muted, textAlign:'center' }}>
              Tip: choose “Save as PDF” as the printer destination to download the receipt.
            </div>
          </div>
        )}
      </ERPModal>

      {/* Auto quotation-image result */}
      {toast && (
        <div style={{
          position:'fixed', right:20, bottom:20, zIndex:250, maxWidth:340, padding:'11px 16px',
          borderRadius:12, background:'rgba(6,17,43,0.97)', border:'1px solid rgba(24,199,122,0.5)',
          color:'#DFF7EC', fontSize:12, fontWeight:700, lineHeight:1.5,
          boxShadow:'0 14px 34px rgba(0,0,0,0.55)',
        }}>
          {toast}
        </div>
      )}

      {/* ═══════════════ IMAGE / PDF STUDIO ═══════════════ */}
      <QuotationDocStudio
        isOpen={studioOpen}
        onClose={() => { setStudioOpen(false); setDemoQuote(null); }}
        quotation={sel || demoQuote || (view === 'form' ? formPreview : null)}
        waHref={selClient?.phone ? waLink(selClient.phone, quotationWhatsApp()) : ''}
        onDocChange={handleStudioChange}
        onSaveImage={handleSaveRender}
        saveDisabledReason={view === 'form' && !editId
          ? 'Save the quotation first — the image is stored on the saved quotation.'
          : ''}
      />
    </div>
  );
}
