import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { getDoc, setDoc, doc, serverTimestamp } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { company, DEFAULT_BANK_DETAILS } from '../../config/company';
import { toInt, formatLKR } from '../money';
import { ERPBtn, ERPInput, ERPTextarea, C } from './ERPui';
import { Download, Printer, Copy, Image as ImageIcon, Plus, Trash2, LayoutTemplate, Sparkles, Save, ExternalLink, ArrowUp, ArrowDown } from 'lucide-react';
import { TEMPLATE_QUOTATION, renderTemplate, renderTemplateBase, drawQuotationShots } from './quotationTemplateRenderer';
import { usePrivateUrl, revOf } from '../usePrivateUrl';

// ────────────────────────────────────────────────────────────────────
// Quotation Image Studio
// Renders the quotation as a real shareable IMAGE (PNG) drawn on a
// canvas — every field is editable first, then Download / Copy (paste
// straight into WhatsApp Web) / Print → Save as PDF.
//
// No new dependencies: HTML5 Canvas 2D + the browser print dialog.
// Page is A4-proportioned at ~150dpi (1240px wide) and grows in height
// if there are many line items, so nothing ever gets cut off.
// ────────────────────────────────────────────────────────────────────

const W = 1240;            // canvas width (px)
const PAD = 72;            // page side padding
const MIN_H = 1754;        // A4 height at this width
const FONT = `Arial, "Helvetica Neue", "Segoe UI", sans-serif`;

const money = (n) => {
  const v = typeof n === 'number' ? n : toInt(n);
  return formatLKR(v);
};

// rounded rectangle path (roundRect is not everywhere yet)
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// word-wrap a string into lines that fit maxWidth
function wrap(ctx, text, maxWidth) {
  const out = [];
  String(text || '').split('\n').forEach(par => {
    const words = par.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); return; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (ctx.measureText(test).width > maxWidth) { out.push(line); line = words[i]; }
      else line = test;
    }
    out.push(line);
  });
  return out;
}

// The letterhead artwork carries a website-flavoured "DOMAIN & HOSTING
// DETAILS" panel and website terms. Feeding it website copy on a Digital
// Marketing / ERP / tax quote is what made old renders promise domain renewal
// to clients who never ordered a website — so the copy is picked from the
// service that is actually being quoted.
const serviceFlavour = (q) => {
  const hay = `${q.service || ''} ${q.serviceType || ''} ${q.projectTitle || ''} ${q.category || ''}`.toLowerCase();
  if (/digital marketing|social media|seo|ad campaign|influencer|branding|content calendar/.test(hay)) return 'marketing';
  if (/website|web site|portfolio|landing|domain|hosting|ecommerce|e-commerce/.test(hay)) return 'website';
  return 'general';
};

// The six rows the letterhead's PAYMENT DETAILS card ships with. Anything the
// owner renames, removes or adds on a quotation is stored on that quotation
// (quoteRows.payRows) — settings/bankDetails stays the default for the next one.
const BANK_ROW_LABELS = [
  ['accountName',   'Account Name'],
  ['bankName',      'Bank'],
  ['branch',        'Branch'],
  ['accountNumber', 'Account No'],
  ['accountType',   'Account Type'],
];

// ── Payment details that stay put ───────────────────────────────
// The owner fills the same bank block into every quotation, so the last set
// typed in the Studio is remembered (this browser + settings/bankDetails) and
// used as the default for the next one. A quotation that already carries its
// own quoteRows.payRows keeps them, and every row stays editable here.
const PAY_DEFAULTS_KEY = 'smart.payRows.v1';
const normPayRow = (r) => ({ label: String(r?.label ?? '').trim(), value: String(r?.value ?? '').trim() });

export function readPayDefaults() {
  try {
    const v = JSON.parse(window.localStorage.getItem(PAY_DEFAULTS_KEY) || 'null');
    return Array.isArray(v) ? v.map(normPayRow).filter(r => r.label && r.value) : [];
  } catch { return []; }
}

// Remember only the repeatable rows: the remark is per quotation and custom
// fields belong to the service being quoted, so neither becomes a default.
function rememberPayDefaults(rows, q) {
  const skip = new Set(['payment remark',
    ...(q?.customFields || []).map(f => String(f.label || '').trim().toLowerCase()).filter(Boolean)]);
  const qn = String(q?.quotationNo || '').trim();
  const defaults = (rows || []).map(normPayRow)
    .filter(r => r.label && r.value && !skip.has(r.label.toLowerCase()) && r.value !== qn);
  try { window.localStorage.setItem(PAY_DEFAULTS_KEY, JSON.stringify(defaults)); } catch { /* private mode */ }
  return defaults;
}

function defaultPayRows(bank, q) {
  const b = bank || {};
  const fromFields = BANK_ROW_LABELS
    .map(([k, label]) => ({ label, value: String(b[k] || '').trim() }))
    .filter(r => r.value);
  const stored = (Array.isArray(b.payRows) && b.payRows.length ? b.payRows : null)
    || (fromFields.length ? fromFields : readPayDefaults());
  const rows = stored.map(normPayRow).filter(r => r.label && r.value);
  const remark = String(q?.quotationNo || '').trim();
  if (remark) rows.push({ label: 'Payment Remark', value: remark });
  // Custom fields typed in the quotation form print here too, with their own title.
  (q?.customFields || []).forEach(f => {
    const label = String(f.label || '').trim();
    if (!label) return;
    if (rows.some(r => r.label.toLowerCase() === label.toLowerCase())) return;
    rows.push({ label, value: String(f.value || '').trim() });
  });
  return rows;
}

function discountRowText(q) {
  const pct = q?.discountMode === 'percent' ? toInt(q?.discountValue) : 0;
  return pct > 0 ? `Less: discount (${pct}%)` : 'Less: discount';
}

// The pricing rows a quotation starts with: its own line items when it has
// them (that is what makes a 2-part digital package print as 2 numbered rows),
// otherwise the single subject line — plus the discount and the advance line.
function defaultPriceRows(q, { priceLabel, subject, total, adv, balance }) {
  const items = (q?.items || [])
    .map(it => ({ text: String(it.label || '').trim(), amount: toInt(it.amount), was: 0, kind: 'item' }))
    .filter(it => it.text && it.amount > 0);
  const rows = items.length ? items : [{ text: priceLabel || subject || 'Scope of work', amount: total, was: 0, kind: 'item' }];
  const discount = toInt(q?.discountAmount);
  if (discount > 0) {
    rows.push({ text: discountRowText(q), amount: -discount, was: 0, kind: 'note' });
  }
  if (adv > 0) {
    rows.push({
      text: `Advance payment — balance ${money(balance)} after completion`,
      amount: adv, was: 0, kind: 'item',
    });
  }
  return rows;
}

// Screenshot crop for the laptop / phone mockups: zoom (1 = cover fit) and
// x/y pan across the room the zoom creates (−1 left/top, 0 centre, 1 right/bottom).
const clampNum = (v, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(v)) ? Number(v) : 0));
export function normShotFit(v) {
  const one = (o) => ({
    zoom: clampNum(o?.zoom || 1, 1, 4),
    x: clampNum(o?.x || 0, -1, 1),
    y: clampNum(o?.y || 0, -1, 1),
  });
  return { laptop: one(v?.laptop), phone: one(v?.phone) };
}

// build the editable document model from a Firestore quotation
export function buildDoc(q, bank) {
  const total  = toInt(q.totalAmount);
  const discount = Math.max(0, toInt(q.discountAmount));
  const itemsSum = (q.items || []).reduce((s, it) => s + toInt(it.amount), 0);
  // The items card sums to the subtotal; the total band prints the net amount.
  const subtotal = Math.max(total, toInt(q.subtotal) || itemsSum || total);
  const paid   = toInt(q.paidTotal);
  const adv    = toInt(q.advanceAmount) || Math.round(total * (toInt(q.advancePct) || 0) / 100);
  const subject = q.projectTitle || q.service || '';
  const scopeLines = String(q.scope || '').split('\n').map(s => s.trim()).filter(Boolean);
  // Balance = what is still owed AFTER the advance. paidTotal only counts
  // money actually received, so a fresh quote used to print "Balance = total"
  // next to "Advance 40%" — the two lines contradicted each other.
  const balance = Math.max(0, total - (paid > 0 ? paid : adv));
  const flavour = serviceFlavour(q);
  const priceLabel = subject || (q.items && q.items[0] && q.items[0].label) || q.service || '';
  const savedRows = q.quoteRows || {};
  // Text the owner typed directly on the letterhead in the Studio. It is
  // stored separately from the quotation's own fields so a studio edit to the
  // printed "Subject / Intro / Service details / Key features" survives the
  // next open — before this, those boxes changed the picture once and were
  // gone as soon as the Studio closed.
  const lh = q.letterhead || {};
  const pick = (v, fallback) => (v == null || v === '' ? fallback : v);
  const pickList = (v, fallback) => (Array.isArray(v) ? v : fallback);

  const introByFlavour = {
    website: `We are pleased to provide this quotation for the ${subject || 'project'} with domain registration and hosting on our company server.`,
    marketing: `We are pleased to provide this quotation for your ${subject || 'digital marketing'} engagement, managed end-to-end by the SMART marketing team.`,
    general: `We are pleased to provide this quotation for the ${subject || 'service'} described below, delivered by the SMART team.`,
  };
  const domainByFlavour = {
    website: [
      'We will purchase and register your preferred domain name (e.g., www.yourname.com) on your behalf.',
      'The website will be hosted on our company server for 1 year.',
      'After 1 year, you need to renew the domain and hosting with us to continue the service.',
      `Renewal will be provided at the same price (${money(total)} per year), which includes domain renewal, server hosting and basic support.`,
    ],
    marketing: [
      'Content calendar, creatives and captions are shared for your approval before anything goes live.',
      'Ad spend (Meta / Google) and any influencer fees are billed to you directly at actuals.',
      'Pages, ad accounts and Google logins stay owned by you — we work with admin access only.',
      `Reporting: weekly performance summary plus a monthly closing review (${money(adv)} advance covers month 1).`,
    ],
    general: [
      'Scope, milestones and handover documents are as listed in the service details.',
      'Client provides the content, credentials and approvals needed to keep delivery on schedule.',
      'Post-delivery support is included for the period stated in the terms below.',
      `Optional annual maintenance can be taken at the same rate (${money(total)} per year) after handover.`,
    ],
  };
  const extraTermsByFlavour = {
    website: [
      'Domain and hosting are provided for 1 year. Renewal after 1 year will be at the same price.',
      'Price includes design, development, domain registration, hosting and 1 year basic support.',
    ],
    marketing: [
      'This is a monthly recurring engagement; either side may stop it at the end of a paid month.',
      'Ad spend, influencer fees and third-party tool subscriptions are borne by the client at actuals.',
    ],
    general: [
      'Price includes the scope listed above; anything outside it is quoted separately.',
      'Client-side delays in content, approvals or access extend the delivery timeline accordingly.',
    ],
  };

  return {
    theme: 'light',
    accent: '#0A5BFF',
    accent2: '#00C6E0',
    title: 'QUOTATION',
    refNo: pick(lh.refNo, q.quotationNo || ''),
    date: pick(lh.date, q.createdAt ? new Date().toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' }) : ''),
    validUntil: pick(lh.validUntil, q.validUntil || ''),
    status: q.status || 'Draft',
    clientName: q.clientName || '',
    clientCompany: q.clientCompany || '',
    project: q.projectTitle || q.service || '',
    description: q.description || '',
    scope: q.scope || '',
    items: (q.items || []).map(it => ({ label: it.label, amount: toInt(it.amount) })),
    subtotal,
    discount,
    advance: adv,
    paid,
    balance,
    total,
    terms: q.terms || q.paymentTerms || '',
    notes: q.notes || '',
    bank: { ...(bank || {}) },
    footer: `This quotation is issued by ${company.fullName}. Feel free to reply on WhatsApp for any clarification.`,

    // ---- optional project screenshots drawn into the laptop / phone ----
    laptopShot: q.laptopShot || '',
    phoneShot: q.phoneShot || '',
    // Per-device crop: { zoom, x, y } set in the Studio's screenshot controls.
    shotFit: q.shotFit || {},

    // ---- template mode (owner's letterhead) ----
    clientLine: pick(lh.clientLine, [q.clientName, q.clientCompany].filter(Boolean).join('  ·  ') || ''),
    subject: pick(lh.subject, subject),
    priceLabel,
    intro: pick(lh.intro, q.description || introByFlavour[flavour]),
    service: pick(lh.service, q.scope || q.description || ''),
    features: pickList(lh.features, scopeLines),
    listPrice: total,
    // 0 / blank = no discount → the letterhead prints only the actual cost.
    // A smaller value than the actual cost prints the red strike-through.
    offerPrice: 0,
    domain: pickList(lh.domain, domainByFlavour[flavour]),
    payRemark: q.quotationNo || '',

    // ── Editable letterhead rows ──────────────────────────────────
    // Pricing rows, the total band's title/amount and the payment label:value
    // rows. Whatever the owner edits in the Studio is written back to the
    // quotation as quoteRows, so the next render (auto image, resend, client
    // portal) reproduces exactly this layout instead of the generic default.
    //
    // An edited set is honoured even when it is EMPTY: a quotation whose owner
    // deleted every payment row must print none — falling back to the defaults
    // whenever the list came back empty is what made an edited quote look
    // "the same as before" the moment it was reopened.
    totalLabel: typeof savedRows.totalLabel === 'string' ? savedRows.totalLabel : 'Total Quotation Amount',
    // 0 = "not overridden" → the renderer uses the quotation's own total.
    totalAmount: toInt(savedRows.totalAmount) || total,
    priceRows: (() => {
      const base = Array.isArray(savedRows.priceRows)
        ? savedRows.priceRows
        : defaultPriceRows(q, { priceLabel, subject, total, adv, balance });
      if (discount <= 0 || !base.length) return base;
      // A saved layout may predate the discount, so the deduction row is added
      // to it as well — unless the owner already wrote a discount line.
      if (base.some(r => /discount|offer/i.test(String(r?.text || '')))) return base;
      const row = { text: discountRowText(q), amount: -discount, was: 0, kind: 'note' };
      const advIdx = base.findIndex(r => /advance/i.test(String(r?.text || '')));
      return advIdx >= 0
        ? [...base.slice(0, advIdx), row, ...base.slice(advIdx)]
        : [...base, row];
    })(),
    payRows: Array.isArray(savedRows.payRows)
      ? savedRows.payRows
      : defaultPayRows(bank, q),

    termList: pickList(lh.termList, [
      `Advance payment of ${money(adv)} is required to start the work.`,
      `Balance payment of ${money(balance)} is to be paid after completion and final approval.`,
      ...extraTermsByFlavour[flavour],
      'Any additional custom features will be quoted separately if required.',
      `This quotation is valid until ${q.validUntil || '—'}.`,
    ]),
  };
}

// Small square icon button used by the repeatable row editors (add / remove /
// re-order a pricing or payment row). Kept local so the Studio stays one file.
function MiniBtn({ children, onClick, title, danger, disabled }) {
  return (
    <button type="button" onClick={onClick} title={title} disabled={disabled}
      style={{ display:'flex', alignItems:'center', justifyContent:'center', width:26, height:26, flexShrink:0,
        borderRadius:7, cursor: disabled ? 'not-allowed' : 'pointer',
        border:`1px solid ${danger ? 'rgba(224,66,60,0.45)' : 'rgba(32,52,93,0.8)'}`,
        background: danger ? 'rgba(224,66,60,0.10)' : 'rgba(10,24,56,0.7)',
        color: danger ? C.red : C.cyan, opacity: disabled ? 0.35 : 1, padding:0 }}>
      {children}
    </button>
  );
}

// "Open saved image" — pulls the stored letterhead through the SDK from its
// Storage path, so no public token URL is ever written to the quotation doc.
function OpenSavedImage({ path, rev }) {
  const [retry, setRetry] = useState(0);
  const { url, busy, err } = usePrivateUrl(path, !!path, `${revOf(rev)}|${retry}`);
  if (busy) {
    return <span style={{ fontSize:11, color:C.muted }}>Opening saved image…</span>;
  }
  if (!url) {
    return (
      <button type="button" onClick={() => setRetry(n => n + 1)}
        title={err || 'Load the saved image again'}
        style={{ display:'flex', alignItems:'center', gap:6, padding:'9px 12px', borderRadius:9, cursor:'pointer',
          background:'rgba(224,66,60,0.12)', border:'1px solid rgba(224,66,60,0.4)', color:C.red, fontWeight:700, fontSize:12 }}>
        <ExternalLink size={13} /> Saved image could not open — Retry
      </button>
    );
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
      style={{ display:'flex', alignItems:'center', gap:6, padding:'9px 12px', borderRadius:9, textDecoration:'none',
        background:'rgba(24,199,122,0.12)', border:'1px solid rgba(24,199,122,0.35)', color:C.green, fontWeight:700, fontSize:12 }}>
      <ExternalLink size={13} /> Open saved image
    </a>
  );
}

export default function QuotationDocStudio({ isOpen, onClose, quotation, waHref, onDocChange, onSaveImage, saveDisabledReason = '' }) {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  // On phones the editor stacks above the preview, so start with it closed —
  // the user should see the letterhead image first, then open the editor.
  const [showEditor, setShowEditor] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.innerWidth > 900;
  });
  // 'template' = the owner's own letterhead (default), 'classic' = the built-in canvas design
  const [mode, setMode] = useState('template');
  const [assetsReady, setAssetsReady] = useState(0);
  const canvasRef = useRef(null);
  const logoRef   = useRef(null);
  const tplRef    = useRef(null);

  // Optional screenshots for the laptop / phone mockups on the letterhead.
  // Stored as small data URLs on the quotation (no Storage round-trip).
  const [shots, setShots] = useState({ laptop:'', phone:'' });
  const shotImgs = useRef({ laptop:null, phone:null });
  // Zoom / position of each screenshot inside its mockup screen.
  const [shotFit, setShotFit] = useState(() => normShotFit(quotation?.shotFit));
  const fitSig = useRef('');
  const fitPending = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setShots({ laptop: quotation?.laptopShot || '', phone: quotation?.phoneShot || '' });
    // Seed the crop controls from the saved document; the signature is set too,
    // so opening the Studio is not mistaken for an edit that needs saving.
    const seed = normShotFit(quotation?.shotFit);
    fitSig.current = JSON.stringify(seed);
    fitPending.current = null;
    setShotFit(seed);
  }, [isOpen, quotation?.id, quotation?.laptopShot, quotation?.phoneShot]);

  // Slider drags should paint immediately but reach Firestore once the hand
  // stops moving — one write per gesture instead of one per pixel.
  useEffect(() => {
    const sig = JSON.stringify(shotFit);
    if (sig === fitSig.current) return undefined;
    fitSig.current = sig;
    fitPending.current = shotFit;
    const t = setTimeout(() => {
      onDocChangeRef.current?.({ shotFit });
      fitPending.current = null;
    }, 450);
    return () => clearTimeout(t);
  }, [shotFit]);

  const patchFit = (k, patch) => setShotFit(prev => ({
    ...prev,
    [k]: { ...prev[k], ...patch },
  }));

  // Decode the data URLs into canvas-ready images (and trigger a repaint).
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    ['laptop', 'phone'].forEach(k => {
      const src = shots[k];
      if (!src) { shotImgs.current[k] = null; return; }
      const im = new Image();
      im.onload  = () => { if (alive) { shotImgs.current[k] = im; setAssetsReady(n => n + 1); } };
      im.onerror = () => { if (alive) { shotImgs.current[k] = null; setAssetsReady(n => n + 1); } };
      im.src = src;
    });
    return () => { alive = false; };
  }, [isOpen, shots.laptop, shots.phone]);

  const set = useCallback((k, v) => setD(p => ({ ...p, [k]: v })), []);

  // ── Row edits are written back onto the quotation ─────────────────
  // The Studio is where a quote is laid out, so the pricing rows, the total
  // band's title/amount and the payment label:value rows are saved on the
  // document as `quoteRows`. That is what makes them survive: the automatic
  // letterhead image on the next save, a resend, and the client portal all
  // rebuild THIS layout instead of falling back to the generic default.
  //
  // Typing is debounced (one write per pause, not per keypress); adding,
  // deleting and re-ordering commit immediately, and anything still pending is
  // flushed when the Studio closes OR unmounts — losing the last edit because
  // the panel vanished mid-debounce is exactly the "it did not save" report.
  const rowsSig   = useRef('');
  const pendingRows = useRef(null);
  const rowsTimer = useRef(null);
  const structuralRef = useRef(false);
  // The parent's handler is re-created on every render (this page has live
  // Firestore listeners), so it is kept in a ref — otherwise each parent render
  // would restart the debounce and a write could never land while typing.
  const onDocChangeRef = useRef(onDocChange);
  useEffect(() => { onDocChangeRef.current = onDocChange; });

  const quoteRef = useRef(quotation);
  useEffect(() => { quoteRef.current = quotation; }, [quotation]);

  const commitRows = useCallback(() => {
    if (rowsTimer.current) { clearTimeout(rowsTimer.current); rowsTimer.current = null; }
    const rows = pendingRows.current;
    if (!rows) return;
    pendingRows.current = null;
    rowsSig.current = JSON.stringify(rows);
    onDocChangeRef.current?.({ quoteRows: rows });
    // The payment block is the same on every quotation — remember what was
    // just approved so the next one opens already filled (still editable).
    const defaults = rememberPayDefaults(rows.payRows, quoteRef.current);
    if (isFirebaseConfigured && defaults.length) {
      setDoc(doc(db, 'settings', 'bankDetails'),
        { payRows: defaults, updatedAt: serverTimestamp() }, { merge: true })
        .catch(() => { /* defaults also live in this browser */ });
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !d || !onDocChangeRef.current) return;
    const rows = {
      priceRows: (d.priceRows || []).map(r => ({
        text: String(r.text || ''), amount: toInt(r.amount), was: toInt(r.was),
        kind: r.kind === 'note' ? 'note' : 'item',
      })),
      payRows: (d.payRows || []).map(r => ({ label: String(r.label || ''), value: String(r.value || '') })),
      totalLabel: String(d.totalLabel ?? ''),
      // 0 = "print the quotation's own total"; only a real override is stored.
      totalAmount: toInt(d.totalAmount) === toInt(d.total) ? 0 : toInt(d.totalAmount),
    };
    const sig = JSON.stringify(rows);
    if (sig === rowsSig.current) return;
    pendingRows.current = rows;
    if (!rowsSig.current) { rowsSig.current = sig; pendingRows.current = null; return; } // seed pass
    if (structuralRef.current) { structuralRef.current = false; commitRows(); return; }
    rowsTimer.current = setTimeout(commitRows, 500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, d?.priceRows, d?.payRows, d?.totalLabel, d?.totalAmount]);

  // ── Letterhead text written straight back onto the quotation ──────
  // The template inputs (subject, intro, service details, key features,
  // domain notes, terms, ref/date/valid-until, TO line) used to live only in
  // this panel's own state: the picture changed while the Studio was open and
  // the edit vanished the moment it closed — the "edit panni save pannalum
  // maari irukku" report. They are now stored as `letterhead` on the doc and
  // buildDoc() prefers them, so reopening shows exactly what was typed.
  const lhSig = useRef('');
  const pendingLH = useRef(null);
  const lhTimer = useRef(null);
  const commitLetterhead = useCallback(() => {
    if (lhTimer.current) { clearTimeout(lhTimer.current); lhTimer.current = null; }
    const lh = pendingLH.current;
    if (!lh) return;
    pendingLH.current = null;
    lhSig.current = JSON.stringify(lh);
    onDocChangeRef.current?.({ letterhead: lh });
  }, []);

  useEffect(() => {
    if (!isOpen || !d || mode !== 'template') return undefined;
    const lh = {
      refNo: String(d.refNo || ''),
      date: String(d.date || ''),
      validUntil: String(d.validUntil || ''),
      clientLine: String(d.clientLine || ''),
      subject: String(d.subject || ''),
      intro: String(d.intro || ''),
      service: String(d.service || ''),
      features: (d.features || []).map(String),
      domain: (d.domain || []).map(String),
      termList: (d.termList || []).map(String),
    };
    const sig = JSON.stringify(lh);
    if (sig === lhSig.current) return undefined;
    if (!lhSig.current) { lhSig.current = sig; return undefined; }  // seed pass
    pendingLH.current = lh;
    lhTimer.current = setTimeout(commitLetterhead, 600);
    return () => clearTimeout(lhTimer.current);
  }, [isOpen, mode, d, commitLetterhead]);

  // Zoom / pan: the last slider position must reach the quotation even when
  // the Studio is closed within the debounce window (that is exactly how a
  // fitted screenshot reverted to the centre on the next open).
  const commitFit = useCallback(() => {
    const v = fitPending.current;
    if (!v) return;
    fitPending.current = null;
    onDocChangeRef.current?.({ shotFit: v });
  }, []);

  // Closing the Studio (and unmounting the page) must never drop a pending edit.
  useEffect(() => {
    if (isOpen) return;
    commitRows();
    commitLetterhead();
    commitFit();
  }, [isOpen, commitRows, commitLetterhead, commitFit]);
  useEffect(() => () => { commitRows(); commitLetterhead(); commitFit(); },
    [commitRows, commitLetterhead, commitFit]);

  // Load bank details (settings/bankDetails) once per open
  useEffect(() => {
    if (!isOpen || !quotation) return;
    let alive = true;
    // New document → the row signature restarts, so the seed pass below is
    // never mistaken for an edit and written back to the wrong quotation.
    rowsSig.current = '';
    pendingRows.current = null;
    lhSig.current = '';
    pendingLH.current = null;
    const seed = buildDoc(quotation, DEFAULT_BANK_DETAILS);
    setD(seed);
    if (!isFirebaseConfigured) return () => { alive = false; };
    getDoc(doc(db, 'settings', 'bankDetails'))
      .then(snap => {
        if (!alive || !snap.exists()) return;
        const b = snap.data();
        if (!(b.bankName || b.accountNumber)) return;
        // The bank defaults arrive after the first seed, so the payment rows
        // are rebuilt from them — unless this quotation already carries its own
        // edited set (quoteRows.payRows), which must not be overwritten. An
        // edited EMPTY set counts too: that quotation has no payment rows.
        const hasOwnRows = Array.isArray(quotation?.quoteRows?.payRows);
        // Bank defaults land after the seed, so the row signature is cleared:
        // this reseed is the document settling, not the admin editing it, and
        // must not be written back as a custom quoteRows set.
        rowsSig.current = '';
        setD(p => ({ ...p, bank: b, payRows: hasOwnRows ? p.payRows : defaultPayRows(b, quotation) }));
      })
      .catch(() => { /* bank section is optional — never block the doc */ });
    return () => { alive = false; };
  }, [isOpen, quotation?.id]);

  // Company logo as a canvas-safe image (same-origin → canvas stays exportable)
  useEffect(() => {
    if (!isOpen) return;
    const img = new Image();
    img.onload  = () => { logoRef.current = img; setAssetsReady(n => n + 1); };
    img.onerror = () => { logoRef.current = null; setAssetsReady(n => n + 1); };
    img.src = company.logos?.lightMode || company.logos?.darkMode || '';
    return () => { img.onload = null; img.onerror = null; };
  }, [isOpen]);

  // Owner's quotation letterhead (public/templates/…) — same-origin so the
  // exported canvas stays untainted. Drawn as the page background in
  // template mode.
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    const img = new Image();
    img.decoding = 'async';
    const done = () => {
      if (!alive) return;
      tplRef.current = img.naturalWidth ? img : null;
      setAssetsReady(n => n + 1);
    };
    img.onload = done;
    img.onerror = done;
    img.src = TEMPLATE_QUOTATION.src;
    if (img.complete && img.naturalWidth) done();
    return () => { alive = false; img.onload = null; img.onerror = null; };
  }, [isOpen]);

  // Brand font for the template (fall back silently until it is ready)
  useEffect(() => {
    if (!isOpen || !document.fonts) return;
    let alive = true;
    document.fonts.ready.then(() => { if (alive) setAssetsReady(n => n + 1); });
    return () => { alive = false; };
  }, [isOpen]);

  // ── The renderer ────────────────────────────────────────────────
  const draw = useCallback(() => {
    // willReadFrequently has to be on the FIRST getContext() call for this
    // canvas: the letterhead renderer reads back several blocks of pixels to
    // erase its sample text, and on a GPU-backed canvas each of those reads
    // costs more than all the drawing.
    const ctx = canvasRef.current?.getContext('2d', { willReadFrequently: true });
    if (!ctx || !d) return;

    const dark = d.theme === 'dark';
    const bg      = dark ? '#061127' : '#FFFFFF';
    const ink     = dark ? '#EAF2FF' : '#0B1F3A';
    const soft    = dark ? '#9FB2CE' : '#4B5563';
    const faint   = dark ? 'rgba(159,178,206,0.55)' : '#6B7280';
    const panelBg = dark ? 'rgba(10,24,56,0.85)' : '#F5F9FF';
    const line    = dark ? 'rgba(32,52,93,0.9)' : '#E3EAF4';

    // ---- pass 1: measure how tall we need (items + wrapped text) ----
    const inner = W - PAD * 2;
    ctx.font = `13px ${FONT}`;
    const descLines  = wrap(ctx, d.description, inner - 28);
    const scopeLines = wrap(ctx, d.scope, inner - 28);
    const termsLines = wrap(ctx, d.terms, inner - 28);
    const noteLines  = wrap(ctx, d.notes, inner - 28);
    ctx.font = `15px ${FONT}`;
    const itemHeights = d.items.map(it => Math.max(46, 24 + wrap(ctx, it.label, inner - 300).length * 21));
    const bank = d.bank || {};
    const bankLines = [
      bank.bankName && `Bank: ${bank.bankName}`,
      bank.accountName && `Account Name: ${bank.accountName}`,
      bank.accountNumber && `Account No: ${bank.accountNumber}`,
      bank.branch && `Branch: ${bank.branch}`,
      bank.swiftCode && `SWIFT: ${bank.swiftCode}`,
      bank.instructions,
    ].filter(Boolean);
    const footLines = wrap(ctx, d.footer, inner - 40);

    const cv = canvasRef.current;

    // Two-pass render: paint once to learn where the content actually ends,
    // then size the page to the content (A4 minimum) and paint for real.
    // Without this, short quotations leave a big empty white strip under the
    // document, which looks broken when sent as an image.
    cv.width = W; cv.height = MIN_H * 3;
    const contentEnd = paint(MIN_H * 3, true);
    // Content-tight page (min 1200px so it still reads like a document) —
    // a fixed A4 height leaves a big empty strip on short quotations.
    const H = Math.max(1200, contentEnd + 190);
    cv.width = W; cv.height = H;
    paint(H, false);

    function paint(H, measureOnly) {

    // ---- background ----
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, d.accent); g.addColorStop(1, d.accent2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, 14);
    // soft brand glow top-right
    const rg = ctx.createRadialGradient(W - 180, 120, 10, W - 180, 120, 340);
    rg.addColorStop(0, dark ? 'rgba(0,198,224,0.16)' : 'rgba(10,91,255,0.10)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, 400);

    let y = 66;

    // ---- header: logo + company ----
    const logo = logoRef.current;
    let headX = PAD;
    if (logo) {
      const lh = 62, lw = Math.round(logo.width / logo.height * lh) || 140;
      ctx.drawImage(logo, PAD, y - 6, Math.min(lw, 190), lh);
      headX = PAD + Math.min(lw, 190) + 18;
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = ink; ctx.font = `bold 27px ${FONT}`;
    ctx.fillText(company.fullName || 'SMART Pvt Ltd', headX, y + 18);
    ctx.fillStyle = faint; ctx.font = `12.5px ${FONT}`;
    ctx.fillText(company.positioning || '', headX, y + 40);
    ctx.fillStyle = soft; ctx.font = `12.5px ${FONT}`;
    const addr1 = `${company.contact.address}`;
    const addr2 = `${company.contact.phone}  ·  ${company.contact.email}`;
    ctx.fillText(addr1, headX, y + 60);
    ctx.fillText(addr2, headX, y + 78);

    // ---- title block (right aligned) ----
    ctx.textAlign = 'right';
    ctx.fillStyle = ink; ctx.font = `900 34px ${FONT}`;
    ctx.fillText(String(d.title || 'QUOTATION').toUpperCase(), W - PAD, y + 24);
    ctx.fillStyle = d.accent; ctx.font = `bold 17px ${FONT}`;
    ctx.fillText(d.refNo ? `Ref: ${d.refNo}` : '', W - PAD, y + 52);
    // status pill
    if (d.status) {
      ctx.font = `bold 13px ${FONT}`;
      const pw = ctx.measureText(d.status).width + 26;
      rr(ctx, W - PAD - pw, y + 66, pw, 28, 14);
      ctx.fillStyle = dark ? 'rgba(0,198,224,0.18)' : 'rgba(10,91,255,0.10)';
      ctx.fill(); ctx.strokeStyle = d.accent; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.fillStyle = dark ? '#8FE9F5' : d.accent;
      ctx.fillText(d.status, W - PAD - pw / 2, y + 85);
    }
    ctx.textAlign = 'left';

    y += 116;
    ctx.strokeStyle = line; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
    y += 30;

    // ---- meta boxes: Prepared For | Quotation details ----
    const colW = (inner - 22) / 2;
    const metaRowH = 26;
    const leftLines = [
      d.clientCompany ? d.clientName : d.clientName,
      d.clientCompany,
    ].filter(Boolean);
    const rightLines = [
      ['Date', d.date],
      ['Valid Until', d.validUntil],
      ['Project', d.project],
    ];
    const boxH = 44 + Math.max(leftLines.length * 24, rightLines.length * metaRowH) + 14;

    // left box
    rr(ctx, PAD, y, colW, boxH, 14); ctx.fillStyle = panelBg; ctx.fill();
    ctx.strokeStyle = line; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = faint; ctx.font = `bold 11px ${FONT}`;
    ctx.fillText('PREPARED FOR', PAD + 18, y + 24);
    let ly = y + 50;
    leftLines.forEach((t, i) => {
      ctx.fillStyle = i === 0 ? ink : soft;
      ctx.font = `${i === 0 ? 'bold 19px' : '15px'} ${FONT}`;
      ctx.fillText(t, PAD + 18, ly); ly += 24;
    });

    // right box
    const rx = PAD + colW + 22;
    rr(ctx, rx, y, colW, boxH, 14); ctx.fillStyle = panelBg; ctx.fill();
    ctx.strokeStyle = line; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = faint; ctx.font = `bold 11px ${FONT}`;
    ctx.fillText('QUOTATION DETAILS', rx + 18, y + 24);
    let ry2 = y + 50;
    rightLines.forEach(([k, v]) => {
      ctx.fillStyle = faint; ctx.font = `13px ${FONT}`; ctx.fillText(k, rx + 18, ry2);
      ctx.fillStyle = ink;  ctx.font = `bold 13px ${FONT}`;
      ctx.textAlign = 'right';
      const vw = String(v || '—');
      ctx.fillText(vw.length > 34 ? vw.slice(0, 33) + '…' : vw, rx + colW - 18, ry2);
      ctx.textAlign = 'left';
      ry2 += metaRowH;
    });

    y += boxH + 30;

    // ---- description / scope ----
    const para = (label, lines) => {
      if (!lines.length) return;
      ctx.fillStyle = faint; ctx.font = `bold 11px ${FONT}`;
      ctx.fillText(label.toUpperCase(), PAD, y);
      y += 22;
      ctx.fillStyle = soft; ctx.font = `14px ${FONT}`;
      lines.forEach(t => { ctx.fillText(t, PAD, y); y += 20; });
      y += 12;
    };
    para('Scope of work', scopeLines);
    para('About this quotation', descLines);

    // ---- items table ----
    ctx.fillStyle = ink; ctx.font = `bold 13px ${FONT}`;
    ctx.fillText('LINE ITEMS', PAD, y);
    y += 12;
    rr(ctx, PAD, y + 12, inner, 40, 10);
    ctx.fillStyle = dark ? 'rgba(10,91,255,0.28)' : 'rgba(10,91,255,0.09)'; ctx.fill();
    ctx.fillStyle = ink; ctx.font = `bold 12.5px ${FONT}`;
    ctx.fillText('#', PAD + 18, y + 37);
    ctx.fillText('DESCRIPTION', PAD + 52, y + 37);
    ctx.textAlign = 'right'; ctx.fillText('AMOUNT', PAD + inner - 18, y + 37); ctx.textAlign = 'left';
    y += 52;

    d.items.forEach((it, i) => {
      const rh = itemHeights[i];
      if (i % 2 === 1) { rr(ctx, PAD, y, inner, rh, 6); ctx.fillStyle = dark ? 'rgba(10,24,56,0.5)' : '#FAFCFF'; ctx.fill(); }
      ctx.strokeStyle = line; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(PAD, y + rh); ctx.lineTo(PAD + inner, y + rh); ctx.stroke();
      ctx.fillStyle = faint; ctx.font = `13px ${FONT}`;
      ctx.fillText(String(i + 1).padStart(2, '0'), PAD + 18, y + 30);
      ctx.fillStyle = ink; ctx.font = `15px ${FONT}`;
      let ty = y + 30;
      wrap(ctx, it.label, inner - 300).forEach(t => { ctx.fillText(t, PAD + 52, ty); ty += 21; });
      ctx.fillStyle = ink; ctx.font = `bold 15px ${FONT}`;
      ctx.textAlign = 'right'; ctx.fillText(money(it.amount), PAD + inner - 18, y + 30); ctx.textAlign = 'left';
      y += rh;
    });

    y += 26;

    // ---- totals ----
    const totW = 420, totX = W - PAD - totW;
    const rows = [
      ['Subtotal', money(toInt(d.subtotal)), false],
      ...(toInt(d.discount) > 0 ? [['Discount', `− ${money(toInt(d.discount))}`, false]] : []),
      [`Advance (${d.advance ? Math.round(toInt(d.advance) / (toInt(d.total) || 1) * 100) : 0}%)`, money(toInt(d.advance)), false],
      ['Paid so far', money(toInt(d.paid)), false],
      ['Balance due', money(toInt(d.balance)), false],
    ];
    let ty2 = y;
    rows.forEach(([k, v, strong]) => {
      ctx.fillStyle = faint; ctx.font = `${strong ? 'bold ' : ''}14px ${FONT}`;
      ctx.fillText(k, totX, ty2 + 4);
      ctx.fillStyle = ink; ctx.font = `${strong ? 'bold ' : ''}14px ${FONT}`;
      ctx.textAlign = 'right'; ctx.fillText(v, totX + totW, ty2 + 4); ctx.textAlign = 'left';
      ty2 += 30;
    });
    // grand total highlight
    const gtH = 62;
    rr(ctx, totX - 20, ty2 + 2, totW + 20, gtH, 14);
    const gg = ctx.createLinearGradient(totX - 20, 0, totX + totW, 0);
    gg.addColorStop(0, d.accent); gg.addColorStop(1, d.accent2);
    ctx.fillStyle = gg; ctx.fill();
    ctx.fillStyle = '#FFFFFF'; ctx.font = `bold 15px ${FONT}`;
    ctx.fillText('TOTAL', totX, ty2 + 40);
    ctx.textAlign = 'right'; ctx.font = `900 24px ${FONT}`;
    ctx.fillText(money(toInt(d.total)), totX + totW - 12, ty2 + 42); ctx.textAlign = 'left';

    // left of totals: terms + notes
    let lyy = y + 4;
    const blockPara = (label, lines) => {
      if (!lines.length) return;
      ctx.fillStyle = faint; ctx.font = `bold 11px ${FONT}`;
      ctx.fillText(label.toUpperCase(), PAD, lyy); lyy += 20;
      ctx.fillStyle = soft; ctx.font = `13.5px ${FONT}`;
      lines.forEach(t => { ctx.fillText(t, PAD, lyy); lyy += 20; });
      lyy += 8;
    };
    blockPara('Payment terms', termsLines);
    blockPara('Notes', noteLines);

    y = Math.max(ty2 + gtH + 40, lyy + 20);

    // ---- bank details ----
    if (bankLines.length) {
      const bh = 44 + bankLines.length * 24 + 8;
      rr(ctx, PAD, y, inner, bh, 14);
      ctx.fillStyle = panelBg; ctx.fill();
      ctx.strokeStyle = d.accent; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.fillStyle = d.accent; ctx.font = `bold 11px ${FONT}`;
      ctx.fillText('PAY / BANK DETAILS', PAD + 18, y + 26);
      let by = y + 50;
      bankLines.forEach(t => { ctx.fillStyle = soft; ctx.font = `13.5px ${FONT}`; ctx.fillText(t, PAD + 18, by); by += 24; });
      y += bh + 28;
    }

    // measuring pass stops here — the footer is drawn on the real pass only
    if (measureOnly) return y;

    // ---- footer ----
    ctx.strokeStyle = line; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(PAD, H - 130); ctx.lineTo(W - PAD, H - 130); ctx.stroke();
    ctx.fillStyle = soft; ctx.font = `13px ${FONT}`;
    let fy = H - 100;
    footLines.forEach(t => { ctx.fillText(t, PAD, fy); fy += 22; });
    ctx.fillStyle = faint; ctx.font = `12px ${FONT}`;
    ctx.fillText(`${company.contact.address}  ·  ${company.contact.phoneDisplay || company.contact.phone}`, PAD, fy + 4);
    ctx.textAlign = 'right';
    ctx.fillStyle = d.accent; ctx.font = `bold 12px ${FONT}`;
    ctx.fillText(`${company.fullName} · ${new Date().getFullYear()}`, W - PAD, fy + 4);
    ctx.textAlign = 'left';

    ctx.fillStyle = g; ctx.fillRect(0, H - 8, W, 8);
    return y;
    }
  }, [d]);

  // ── Template renderer (the owner's own letterhead) ──────────────
  // Painting the letterhead means re-deriving the sample-text ink removal from
  // pixels — ~1 s at export size. That is far too slow to repeat while a zoom /
  // pan slider moves, so the letterhead WITHOUT screenshots is cached in an
  // offscreen canvas and each fit change only composites that cache + the two
  // screens (a couple of drawImage calls). The cache is rebuilt whenever the
  // document content (rows, text, shots) changes.
  const baseCanvas = useRef(null);
  const baseKey = useRef(null);
  const drawTemplate = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv || !d) return;
    // Shots are excluded from the cache key: they are composited separately.
    const key = JSON.stringify({ ...d, shotFit: null, assetsReady });
    if (!baseCanvas.current || baseKey.current !== key) {
      const nextBase = document.createElement('canvas');
      renderTemplateBase(nextBase, tplRef.current, { ...d, shots: {} }, TEMPLATE_QUOTATION.scale);
      baseCanvas.current = nextBase;
      baseKey.current = key;
    }
    const base = baseCanvas.current;
    if (base && base.width) {
      if (cv.width !== base.width || cv.height !== base.height) {
        cv.width = base.width; cv.height = base.height;
      }
      const S = base.width / TEMPLATE_QUOTATION.width;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(base, 0, 0);
      ctx.setTransform(S, 0, 0, S, 0, 0);
      drawQuotationShots(ctx, {
        ...d,
        shotFit,
        shots: { laptop: shotImgs.current.laptop, phone: shotImgs.current.phone },
      });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    renderTemplate(cv, tplRef.current, {
      ...d,
      shots: { laptop: shotImgs.current.laptop, phone: shotImgs.current.phone },
      shotFit,
    });
  }, [d, assetsReady, shotFit]);

  useEffect(() => {
    if (mode === 'template') drawTemplate();
    else draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, draw, drawTemplate, assetsReady]);

  // Start on the owner's template every time the studio opens
  useEffect(() => { if (isOpen) setMode('template'); }, [isOpen]);

  // ── Exports ─────────────────────────────────────────────────────
  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(''), 2600); };

  // ── Laptop / phone screenshots ─────────────────────────────────
  const shotField = (k) => (k === 'laptop' ? 'laptopShot' : 'phoneShot');
  const pickShot = (k) => (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) { flash('Choose an image file.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const im = new Image();
      im.onload = () => {
        // Downscale so two screenshots still fit comfortably in one Firestore
        // document (1 MB limit) — the mockup is only ~650 px at export size.
        const maxW = 760;
        const sc = Math.min(1, maxW / im.width);
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(im.width * sc));
        cv.height = Math.max(1, Math.round(im.height * sc));
        const cx = cv.getContext('2d');
        cx.fillStyle = '#FFFFFF'; cx.fillRect(0, 0, cv.width, cv.height);
        cx.drawImage(im, 0, 0, cv.width, cv.height);
        const data = cv.toDataURL('image/jpeg', 0.72);
        setShots(s => ({ ...s, [k]: data }));
        patchFit(k, { zoom:1, x:0, y:0 });   // a new picture starts centred
        onDocChange?.({ [shotField(k)]: data });
        flash(`${k === 'laptop' ? 'Laptop' : 'Phone'} screenshot added`);
      };
      im.onerror = () => flash('That image could not be read.');
      im.src = reader.result;
    };
    reader.readAsDataURL(file);
  };
  const clearShot = (k) => {
    setShots(s => ({ ...s, [k]: '' }));
    shotImgs.current[k] = null;
    patchFit(k, { zoom:1, x:0, y:0 });
    onDocChange?.({ [shotField(k)]: '' });
    setAssetsReady(n => n + 1);
  };


  const downloadPNG = () => {
    const cv = canvasRef.current; if (!cv) return;
    setBusy('png');
    cv.toBlob(blob => {
      setBusy('');
      if (!blob) return flash('Could not build the image — try again.');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${(d.refNo || 'quotation').replace(/[^\w-]+/g, '_')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      flash('Image downloaded — attach it in WhatsApp.');
    }, 'image/png');
  };

  // Save the rendered letterhead onto the quotation itself, so it can be
  // reopened / sent later instead of being only a one-time download.
  const saveToQuotation = async () => {
    const cv = canvasRef.current; if (!cv || !onSaveImage) return;
    setBusy('save');
    try {
      const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.88));
      if (!blob) throw new Error('Could not build the image — try again.');
      await onSaveImage(blob);
      flash('Saved to quotation — open it anytime from the quotation.');
    } catch (e) {
      flash(e?.message || 'Could not save — try again.');
    } finally { setBusy(''); }
  };

  const copyImage = async () => {
    const cv = canvasRef.current; if (!cv) return;
    setBusy('copy');
    try {
      const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      flash('Copied! Paste (Ctrl+V) in WhatsApp.');
    } catch {
      flash('Copy not supported here — use Download instead.');
    } finally { setBusy(''); }
  };

  const printPDF = () => {
    const cv = canvasRef.current; if (!cv) return;
    const url = cv.toDataURL('image/png');
    const win = window.open('', '_blank', 'width=900,height=1100');
    if (!win) return flash('Pop-up blocked — allow pop-ups to print.');
    win.document.write(`
      <html><head><title>${d.refNo || 'Quotation'}</title>
      <style>@page{size:A4;margin:0}body{margin:0}img{width:100%;display:block}</style>
      </head><body><img src="${url}" onload="setTimeout(()=>{window.focus();window.print();},250)"/></body></html>`);
    win.document.close();
  };

  if (!isOpen || !d) return null;

  const ed = (k) => (e) => set(k, e.target.value);
  const numEd = (k) => (e) => set(k, toInt(e.target.value));
  const listEd = (k) => (e) => set(k, e.target.value.split('\n'));

  // ── repeatable rows (pricing / payment) ─────────────────────────
  // The letterhead's pricing card and payment card are laid out dynamically
  // from these arrays, so a row can be added, retitled, re-ordered or deleted
  // per quotation — that is the whole point of the editor below.
  const rowsOf = (k) => Array.isArray(d[k]) ? d[k] : [];
  const patchRow = (k, i, patch) => set(k, rowsOf(k).map((r, j) => j === i ? { ...r, ...patch } : r));
  // Adding / deleting / re-ordering is a click, not typing — flag it so the
  // write below commits at once instead of waiting out the typing debounce.
  const structural = () => { structuralRef.current = true; };
  const dropRow  = (k, i)         => { structural(); set(k, rowsOf(k).filter((_, j) => j !== i)); };
  const addRow   = (k, blank)     => { structural(); set(k, [...rowsOf(k), blank]); };
  const moveRow  = (k, i, dir)    => {
    const rows = [...rowsOf(k)];
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    [rows[i], rows[j]] = [rows[j], rows[i]];
    structural();
    set(k, rows);
  };
  const rowIn = {
    background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`, borderRadius:8,
    padding:'7px 9px', color:C.text, fontSize:11.5, outline:'none', minWidth:0, width:'100%',
  };
  const rowCard = {
    display:'flex', flexDirection:'column', gap:6, padding:8, borderRadius:10,
    border:'1px solid rgba(32,52,93,0.7)', background:'rgba(4,13,31,0.45)',
  };

  const section = (label) => (
    <div style={{ display:'flex', alignItems:'center', gap:8, marginTop:4 }}>
      <span style={{ fontSize:10.5, fontWeight:800, letterSpacing:'0.06em', color:C.cyan }}>{label.toUpperCase()}</span>
      <span style={{ flex:1, height:1, background:'rgba(32,52,93,0.6)' }} />
    </div>
  );

  // The backdrop never closes this box — only its own Close / Save buttons do,
  // so an accidental click outside cannot throw away the letterhead being edited.
  return createPortal(
    <div className="doc-studio-overlay" style={{ position:'fixed', inset:0, zIndex:220, background:'rgba(0,0,0,0.78)', backdropFilter:'blur(8px)', display:'flex', alignItems:'center', justifyContent:'center', padding:16 }}>
      <div className="doc-studio-modal" style={{ width:'100%', maxWidth:1180, height:'92vh', background:'rgba(6,17,43,0.99)', border:'1px solid rgba(32,52,93,0.7)', borderRadius:18, boxShadow:'0 30px 90px rgba(0,0,0,0.7)', display:'flex', flexDirection:'column', overflow:'hidden' }}>
        {/* header */}
        <div className="doc-studio-head" style={{ padding:'14px 20px', borderBottom:'1px solid rgba(32,52,93,0.6)', display:'flex', alignItems:'center', gap:12, flexWrap:'wrap' }}>
          <ImageIcon size={18} style={{ color:C.cyan }} />
          <div style={{ flex:1 }}>
            <div style={{ fontSize:14, fontWeight:800, color:'#fff' }}>Quotation Image Studio</div>
            <div className="doc-studio-sub" style={{ fontSize:11, color:C.muted, marginTop:1 }}>
              {mode === 'template' ? 'Your letterhead · edit the fields · send as image / PDF' : 'Classic design · edit → send as image / PDF'}
            </div>
          </div>
          <div style={{ display:'flex', gap:4, padding:3, background:'rgba(4,13,31,0.8)', border:'1px solid rgba(32,52,93,0.7)', borderRadius:10 }}>
            <ERPBtn size="sm" variant={mode === 'template' ? 'primary' : 'ghost'} onClick={() => setMode('template')}>
              <LayoutTemplate size={12} /> My template
            </ERPBtn>
            <ERPBtn size="sm" variant={mode === 'classic' ? 'primary' : 'ghost'} onClick={() => setMode('classic')}>
              <Sparkles size={12} /> Classic
            </ERPBtn>
          </div>
          {msg && <span style={{ fontSize:11.5, fontWeight:700, color:'#18C77A' }}>{msg}</span>}
          <ERPBtn size="sm" variant="ghost" onClick={() => setShowEditor(s => {
            const next = !s;
            if (next && typeof window !== 'undefined' && window.innerWidth <= 900) {
              setTimeout(() => document.querySelector('.doc-studio-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
            }
            return next;
          })}>{showEditor ? 'Hide editor' : 'Show editor'}</ERPBtn>
          <ERPBtn size="sm" variant="ghost" onClick={onClose}>✕ Close</ERPBtn>
        </div>

        <div className="doc-studio-body">
          {/* editor */}
          {showEditor && (
            <div className="doc-studio-editor" style={{ display:'flex', flexDirection:'column', gap:10 }}>
              {mode === 'template' ? (
                <>
                  <div style={{ display:'flex', gap:8 }}>
                    <ERPInput label="Quotation No" value={d.refNo} onChange={ed('refNo')} style={{ flex:1 }} />
                  </div>
                  <div style={{ display:'flex', gap:8 }}>
                    <ERPInput label="Date" value={d.date} onChange={ed('date')} style={{ flex:1 }} />
                    <ERPInput label="Valid until" value={d.validUntil} onChange={ed('validUntil')} style={{ flex:1 }} />
                  </div>
                  <ERPInput label="Client (TO)" value={d.clientLine} onChange={ed('clientLine')} />
                  <ERPInput label="Subject" value={d.subject} onChange={ed('subject')} />
                  <ERPTextarea label="Intro paragraph" value={d.intro} onChange={ed('intro')} rows={3} />
                  <ERPTextarea label="Service details" value={d.service} onChange={ed('service')} rows={4} />

                  {section('Key features')}
                  <ERPTextarea label="One feature per line (tick list)" value={d.features.join('\n')} onChange={listEd('features')} rows={8} />

                  {section('Pricing rows')}
                  {rowsOf('priceRows').map((r, i) => (
                    <div key={i} style={rowCard}>
                      <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                        <span style={{ width:18, textAlign:'center', fontSize:11, fontWeight:800, color:C.cyan, flexShrink:0 }}>
                          {r.kind === 'note' ? '·' : i + 1}
                        </span>
                        <input value={r.text || ''} placeholder="Row description — e.g. Website + Google Business Profile + SEO"
                          onChange={e => patchRow('priceRows', i, { text: e.target.value })} style={rowIn} />
                        <MiniBtn title="Remove row" danger onClick={() => dropRow('priceRows', i)}><Trash2 size={12} /></MiniBtn>
                      </div>
                      <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                        <input value={r.amount || ''} type="number" placeholder="Amount" title="Amount (LKR)"
                          onChange={e => patchRow('priceRows', i, { amount: toInt(e.target.value) })}
                          style={{ ...rowIn, width:86, textAlign:'right' }} />
                        <input value={r.was || ''} type="number" placeholder="Was" title="Old price to strike through (optional)"
                          onChange={e => patchRow('priceRows', i, { was: toInt(e.target.value) })}
                          style={{ ...rowIn, width:74, textAlign:'right' }} />
                        <select value={r.kind === 'note' ? 'note' : 'item'} title="Row style"
                          onChange={e => patchRow('priceRows', i, { kind: e.target.value })}
                          style={{ ...rowIn, width:78, flexShrink:0 }}>
                          <option value="item">Item</option>
                          <option value="note">Note</option>
                        </select>
                        <div style={{ marginLeft:'auto', display:'flex', gap:4 }}>
                          <MiniBtn title="Move up" disabled={i === 0} onClick={() => moveRow('priceRows', i, -1)}><ArrowUp size={12} /></MiniBtn>
                          <MiniBtn title="Move down" disabled={i === rowsOf('priceRows').length - 1} onClick={() => moveRow('priceRows', i, 1)}><ArrowDown size={12} /></MiniBtn>
                        </div>
                      </div>
                    </div>
                  ))}
                  <div style={{ display:'flex', gap:6 }}>
                    <ERPBtn size="sm" variant="secondary" onClick={() => addRow('priceRows', { text:'', amount:0, was:0, kind:'item' })}>
                      <Plus size={11} /> Add row
                    </ERPBtn>
                    <ERPBtn size="sm" variant="ghost" onClick={() => addRow('priceRows', { text:'', amount:0, was:0, kind:'note' })}>
                      <Plus size={11} /> Note line
                    </ERPBtn>
                  </div>
                  <ERPInput label="Blue total row — title" value={d.totalLabel} onChange={ed('totalLabel')}
                    placeholder="Total Quotation Amount" />
                  <ERPInput label="Total printed in the blue row (LKR)" type="number" value={d.totalAmount} onChange={numEd('totalAmount')} />

                  <ERPTextarea label="Domain & hosting notes (one per line)" value={d.domain.join('\n')} onChange={listEd('domain')} rows={4} />

                  {section('Project screenshots')}
                  {[
                    { k:'laptop', label:'Laptop screen', hint:'Wide screenshot works best' },
                    { k:'phone',  label:'Phone screen',  hint:'Portrait screenshot' },
                  ].map(s => (
                    <div key={s.k} style={{ padding:8, borderRadius:10,
                      border:'1px dashed rgba(32,52,93,0.8)', background:'rgba(4,13,31,0.45)' }}>
                      <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                        <div style={{ width:64, height:48, borderRadius:6, overflow:'hidden', flexShrink:0,
                          background:'rgba(10,24,56,0.9)', display:'flex', alignItems:'center', justifyContent:'center' }}>
                          {shots[s.k]
                            ? <img src={shots[s.k]} alt="" style={{ width:'100%', height:'100%', objectFit:'cover' }} />
                            : <ImageIcon size={15} style={{ color:C.muted }} />}
                        </div>
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ fontSize:11.5, fontWeight:700, color:C.text }}>{s.label}</div>
                          <div style={{ fontSize:9.5, color:C.muted }}>{shots[s.k] ? 'Uploaded — shown in the mockup' : s.hint}</div>
                        </div>
                        <label style={{ padding:'6px 10px', borderRadius:8, cursor:'pointer', fontSize:10.5, fontWeight:700,
                          background:'rgba(0,102,255,0.16)', border:'1px solid rgba(0,102,255,0.5)', color:'#8CC2FF', flexShrink:0 }}>
                          {shots[s.k] ? 'Change' : 'Upload'}
                          <input type="file" accept="image/*" onChange={pickShot(s.k)} style={{ display:'none' }} />
                        </label>
                        {shots[s.k] && (
                          <button onClick={() => clearShot(s.k)} title="Remove screenshot"
                            style={{ background:'none', border:'none', color:C.red, cursor:'pointer', display:'flex', flexShrink:0 }}>
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>

                      {/* Zoom + pan: the crop never leaves the picture, so the
                          screen always fills edge to edge. */}
                      {shots[s.k] && (
                        <div style={{ marginTop:8, padding:'8px 10px', borderRadius:8,
                          background:'rgba(10,24,56,0.55)', border:`1px solid ${C.border}`,
                          display:'flex', flexDirection:'column', gap:6 }}>
                          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                            <span style={{ fontSize:9.5, fontWeight:800, color:C.cyan, letterSpacing:'0.5px' }}>
                              FIT INSIDE THE SCREEN
                            </span>
                            <button type="button" onClick={() => patchFit(s.k, { zoom:1, x:0, y:0 })}
                              style={{ background:'none', border:'none', color:C.muted, fontSize:9.5, fontWeight:700, cursor:'pointer' }}>
                              Reset
                            </button>
                          </div>
                          {[
                            { key:'zoom', label:'Zoom',     min:1,   max:3, step:0.02, text:v => `${v.toFixed(2)}×` },
                            { key:'x',    label:'Move ↔',   min:-1,  max:1, step:0.01, text:v => `${Math.round(v * 100)}%` },
                            { key:'y',    label:'Move ↕',   min:-1,  max:1, step:0.01, text:v => `${Math.round(v * 100)}%` },
                          ].map(f => (
                            <label key={f.key} style={{ display:'flex', alignItems:'center', gap:8 }}>
                              <span style={{ width:50, flexShrink:0, fontSize:10, color:C.subtle }}>{f.label}</span>
                              <input type="range" min={f.min} max={f.max} step={f.step}
                                value={shotFit[s.k][f.key]}
                                onChange={e => patchFit(s.k, { [f.key]: Number(e.target.value) })}
                                style={{ flex:1, minWidth:0, accentColor:C.blue }}/>
                              <span style={{ width:40, flexShrink:0, textAlign:'right', fontSize:9.5, color:C.muted,
                                fontVariantNumeric:'tabular-nums' }}>{f.text(shotFit[s.k][f.key])}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}


                  {section('Payment / detail rows')}
                  {rowsOf('payRows').map((r, i) => (
                    <div key={i} style={{ ...rowCard, flexDirection:'row', alignItems:'center', flexWrap:'wrap' }}>
                      <input value={r.label || ''} placeholder="Title" title="Row title"
                        onChange={e => patchRow('payRows', i, { label: e.target.value })} style={{ ...rowIn, width:96, flexShrink:0 }} />
                      <input value={r.value || ''} placeholder="Value" title="Value"
                        onChange={e => patchRow('payRows', i, { value: e.target.value })} style={{ ...rowIn, flex:1 }} />
                      <div style={{ display:'flex', gap:4 }}>
                        <MiniBtn title="Move up" disabled={i === 0} onClick={() => moveRow('payRows', i, -1)}><ArrowUp size={12} /></MiniBtn>
                        <MiniBtn title="Move down" disabled={i === rowsOf('payRows').length - 1} onClick={() => moveRow('payRows', i, 1)}><ArrowDown size={12} /></MiniBtn>
                        <MiniBtn title="Remove row" danger onClick={() => dropRow('payRows', i)}><Trash2 size={12} /></MiniBtn>
                      </div>
                    </div>
                  ))}
                  <div style={{ display:'flex', gap:6 }}>
                    <ERPBtn size="sm" variant="secondary" onClick={() => addRow('payRows', { label:'', value:'' })}>
                      <Plus size={11} /> Add row
                    </ERPBtn>
                  </div>


                  {section('Terms & conditions')}
                  <ERPTextarea label="One term per line" value={d.termList.join('\n')} onChange={listEd('termList')} rows={7} />
                  <div style={{ height:12 }} />
                </>
              ) : (
                <>
              <div style={{ display:'flex', gap:8 }}>
                <ERPInput label="Title" value={d.title} onChange={ed('title')} style={{ flex:1 }} />
                <ERPInput label="Ref No" value={d.refNo} onChange={ed('refNo')} style={{ width:130 }} />
              </div>
              <div style={{ display:'flex', gap:8 }}>
                <ERPInput label="Date" value={d.date} onChange={ed('date')} style={{ flex:1 }} />
                <ERPInput label="Valid Until" value={d.validUntil} onChange={ed('validUntil')} style={{ flex:1 }} />
              </div>
              <ERPInput label="Status stamp" value={d.status} onChange={ed('status')} />
              <div style={{ height:1, background:'rgba(32,52,93,0.6)' }} />
              <ERPInput label="Client name" value={d.clientName} onChange={ed('clientName')} />
              <ERPInput label="Client company" value={d.clientCompany} onChange={ed('clientCompany')} />
              <ERPInput label="Project" value={d.project} onChange={ed('project')} />
              <ERPTextarea label="Scope of work" value={d.scope} onChange={ed('scope')} rows={3} />
              <ERPTextarea label="Description" value={d.description} onChange={ed('description')} rows={3} />
              <div style={{ height:1, background:'rgba(32,52,93,0.6)' }} />

              {/* items */}
              <div style={{ fontSize:11, fontWeight:700, color:C.subtle, display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                Line items
                <ERPBtn size="sm" variant="ghost" onClick={() => set('items', [...d.items, { label:'', amount:0 }])}>
                  <Plus size={11} /> Add
                </ERPBtn>
              </div>
              {d.items.map((it, i) => (
                <div key={i} style={{ display:'flex', gap:6, alignItems:'flex-end' }}>
                  <ERPInput label={i === 0 ? 'Description' : undefined} value={it.label}
                    onChange={e => set('items', d.items.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                    style={{ flex:1 }} />
                  <ERPInput label={i === 0 ? 'Amount' : undefined} type="number" value={it.amount}
                    onChange={e => set('items', d.items.map((x, j) => j === i ? { ...x, amount: toInt(e.target.value) } : x))}
                    style={{ width:100 }} />
                  <button title="Remove" onClick={() => set('items', d.items.filter((_, j) => j !== i))}
                    style={{ background:'none', border:'1px solid rgba(32,52,93,0.6)', borderRadius:8, padding:'8px', color:C.red, cursor:'pointer', marginBottom:2 }}>
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
              <div style={{ height:1, background:'rgba(32,52,93,0.6)' }} />

              <div style={{ display:'flex', gap:8 }}>
                <ERPInput label="Subtotal" type="number" value={d.subtotal} onChange={numEd('subtotal')} style={{ flex:1 }} />
                <ERPInput label="Advance" type="number" value={d.advance} onChange={numEd('advance')} style={{ flex:1 }} />
              </div>
              <div style={{ display:'flex', gap:8 }}>
                <ERPInput label="Paid" type="number" value={d.paid} onChange={numEd('paid')} style={{ flex:1 }} />
                <ERPInput label="Balance" type="number" value={d.balance} onChange={numEd('balance')} style={{ flex:1 }} />
              </div>
              <ERPInput label="Total (big print)" type="number" value={d.total} onChange={numEd('total')} />
              <ERPTextarea label="Payment terms" value={d.terms} onChange={ed('terms')} rows={2} />
              <ERPTextarea label="Notes" value={d.notes} onChange={ed('notes')} rows={2} />
              <ERPTextarea label="Footer message" value={d.footer} onChange={ed('footer')} rows={2} />

              {/* bank */}
              <div style={{ height:1, background:'rgba(32,52,93,0.6)' }} />
              <div style={{ fontSize:11, fontWeight:700, color:C.subtle }}>Bank / payment details</div>
              <ERPInput label="Bank" value={d.bank?.bankName || ''} onChange={e => set('bank', { ...d.bank, bankName: e.target.value })} />
              <ERPInput label="Account name" value={d.bank?.accountName || ''} onChange={e => set('bank', { ...d.bank, accountName: e.target.value })} />
              <ERPInput label="Account number" value={d.bank?.accountNumber || ''} onChange={e => set('bank', { ...d.bank, accountNumber: e.target.value })} />
              <ERPInput label="Branch" value={d.bank?.branch || ''} onChange={e => set('bank', { ...d.bank, branch: e.target.value })} />

              {/* style */}
              <div style={{ height:1, background:'rgba(32,52,93,0.6)' }} />
              <div style={{ display:'flex', gap:8, alignItems:'center' }}>
                <label style={{ fontSize:11, color:C.subtle, fontWeight:600 }}>Theme</label>
                <ERPBtn size="sm" variant={d.theme === 'light' ? 'primary' : 'secondary'} onClick={() => set('theme','light')}>Light</ERPBtn>
                <ERPBtn size="sm" variant={d.theme === 'dark' ? 'primary' : 'secondary'} onClick={() => set('theme','dark')}>Dark</ERPBtn>
                <span style={{ marginLeft:'auto', fontSize:11, color:C.subtle }}>Accent</span>
                <input type="color" value={d.accent} onChange={e => set('accent', e.target.value)}
                  style={{ width:34, height:26, background:'none', border:'1px solid rgba(32,52,93,0.6)', borderRadius:6, cursor:'pointer' }} />
              </div>
              <div style={{ height:12 }} />
                </>
              )}
            </div>
          )}

          {/* preview */}
          <div className="doc-studio-preview" style={{ background:'rgba(4,13,31,0.6)', border:'1px solid rgba(32,52,93,0.6)', borderRadius:14 }}>
            <canvas ref={canvasRef} style={{ borderRadius:8, boxShadow:'0 18px 50px rgba(0,0,0,0.55)', background:'#fff' }} />
          </div>
        </div>

        {/* action bar */}
        <div style={{ padding:'12px 18px', borderTop:'1px solid rgba(32,52,93,0.6)', display:'flex', gap:10, alignItems:'center', flexWrap:'wrap' }}>
          {onSaveImage && (
            <ERPBtn variant="primary" onClick={saveToQuotation} disabled={!!busy || !!saveDisabledReason}
              title={saveDisabledReason || 'Store this exact image on the quotation'}>
              <Save size={14} /> {busy === 'save' ? 'Saving…' : 'Save to quotation'}
            </ERPBtn>
          )}
          <ERPBtn variant={onSaveImage ? 'secondary' : 'primary'} onClick={downloadPNG} disabled={!!busy}><Download size={14} /> {busy === 'png' ? 'Building…' : 'Download image'}</ERPBtn>
          <ERPBtn variant="secondary" onClick={copyImage} disabled={!!busy}><Copy size={14} /> Copy image</ERPBtn>
          <ERPBtn variant="secondary" onClick={printPDF}><Printer size={14} /> Print / Save PDF</ERPBtn>
          {quotation?.renderImage?.path && <OpenSavedImage path={quotation.renderImage.path} rev={quotation.renderImage.savedAt} />}
          {waHref && (
            <a href={waHref} target="_blank" rel="noopener noreferrer"
              style={{ display:'flex', alignItems:'center', gap:6, padding:'9px 14px', borderRadius:9, textDecoration:'none',
                background:'linear-gradient(135deg,#25D366,#128C7E)', color:'#fff', fontWeight:700, fontSize:12 }}>
              Open WhatsApp
            </a>
          )}
          <span style={{ marginLeft:'auto', fontSize:11, color:saveDisabledReason ? C.cyan : C.muted }}>
            {saveDisabledReason || 'Tip: Copy image → WhatsApp Web → Ctrl+V → Send'}
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
