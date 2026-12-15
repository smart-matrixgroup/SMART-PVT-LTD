// ─────────────────────────────────────────────────────────────────
//  Finance module — Income + Expenses.
//  Income is fed automatically from invoice / quotation payments
//  (advances, parts, finals) and can also be entered manually for
//  investments, trusts, refunds, etc.
//  Expenses are manual office/client spend records with categories.
// ─────────────────────────────────────────────────────────────────
import React, { useState, useEffect, useMemo } from 'react';
import {
  collection, onSnapshot, addDoc, deleteDoc, doc, setDoc, updateDoc,
  serverTimestamp, arrayUnion, getDoc,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  ERPPanel, ERPPanelHeader, ERPBtn, ERPModal, ERPSlideDrawer, ERPInput, ERPTextarea,
  ERPSelect, ERPEmpty, C
} from '../components/ERPui';
import {
  Wallet, TrendingUp, DollarSign, Plus, Trash2, Pencil,
  AlertTriangle, ShoppingBag, RefreshCw, Download, Search, Activity,
  BarChart3, PieChart, ArrowUpRight, ArrowDownRight, Calendar
} from 'lucide-react';
import { toInt, formatLKR, fmtDate, todayISO } from '../money';
import { formatAdminName } from '../utils/adminDisplay';
import { saveTablePdf } from '../utils/reportPdf';
import {
  DEV_FINANCE_INCOME, DEV_FINANCE_EXPENSES, defaultExpenseCategories,
  financeErrorText, expenseTotal
} from '../finance/financeSync';
import { RULES_PAGE } from '../rulesNotice';

const INCOME_CATEGORIES = ['Investment', 'Trust', 'Refund', 'Client Payment', 'Other'];
const PAYMENT_METHODS = ['Bank Transfer', 'Cash', 'Card', 'Cheque', 'Online / PayHere', 'Other'];
const SETTINGS_DOC_ID = 'financeSettings';

const monthLabel = (key) => {
  if (!key) return 'All time';
  const d = new Date(`${key}-01T00:00:00`);
  return Number.isNaN(d.getTime()) ? key
    : d.toLocaleString('en', { month: 'long', year: 'numeric' });
};
const monthShort = (key) => {
  const d = new Date(`${key}-01T00:00:00`);
  return Number.isNaN(d.getTime()) ? key : d.toLocaleString('en', { month: 'short' });
};

const CAT_GRADIENTS = [
  'linear-gradient(90deg, #F05A67, #F5B942)',
  'linear-gradient(90deg, #8B5CF6, #00D9FF)',
  'linear-gradient(90deg, #0066FF, #00D9FF)',
  'linear-gradient(90deg, #18C77A, #00D9FF)',
  'linear-gradient(90deg, #F5B942, #F05A67)',
  'linear-gradient(90deg, #00D9FF, #8B5CF6)',
];

// ── Small display pieces (no hover movement anywhere) ──────────────
function FlowChip({ Icon, color, value, label }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8, padding: '7px 11px', borderRadius: 10,
      background: `${color}12`, border: `1px solid ${color}3a`,
    }}>
      <Icon size={14} style={{ color }} />
      <div style={{ lineHeight: 1.15 }}>
        <div style={{ fontSize: 12.5, fontWeight: 900, color }}>{value}</div>
        <div style={{ fontSize: 9, fontWeight: 700, color: C.muted, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{label}</div>
      </div>
    </div>
  );
}

function MiniStat({ icon: Icon, color, value, label }) {
  return (
    <div style={{
      padding: '9px 11px', borderRadius: 11, background: 'rgba(4,13,31,0.55)',
      border: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 9,
    }}>
      <span style={{
        width: 24, height: 24, borderRadius: 8, flexShrink: 0, display: 'inline-flex',
        alignItems: 'center', justifyContent: 'center', background: `${color}18`,
        border: `1px solid ${color}33`, boxShadow: `0 0 12px ${color}22`,
      }}>
        <Icon size={12} style={{ color }} />
      </span>
      <div style={{ lineHeight: 1.2, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 900, color: C.text }}>{value}</div>
        <div style={{ fontSize: 9, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{label}</div>
      </div>
    </div>
  );
}

export default function ERPFinance() {
  const { isDevSession, currentUser } = useAuth();
  const live = isFirebaseConfigured && !isDevSession;

  const adminName = formatAdminName(currentUser);
  const adminEmail = currentUser?.email || '';

  const [tab, setTab] = useState('all');
  const [periodMode, setPeriodMode] = useState('month'); // 'month' | 'year' | 'all'
  const [month, setMonth] = useState(() => todayISO().slice(0, 7));
  const [year, setYear] = useState(() => todayISO().slice(0, 4));
  const [searchQ, setSearchQ] = useState('');
  const [catFilter, setCatFilter] = useState('All');
  const [incomes, setIncomes] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [categories, setCategories] = useState(defaultExpenseCategories());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [openIncome, setOpenIncome] = useState(false);
  const [editingIncomeId, setEditingIncomeId] = useState(null);
  const [incomeForm, setIncomeForm] = useState({
    date: todayISO(), source: '', category: '', method: 'Bank Transfer', receivedBy: 'Admin', amount: '', remark: ''
  });
  const [openExpense, setOpenExpense] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState(null);
  const [expenseForm, setExpenseForm] = useState({
    date: todayISO(), category: '', item: '', paidBy: 'Admin', paidTo: '', quantity: '', unitPrice: '', amount: '', remark: ''
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  // Amber, non-blocking note — the record saved but something secondary did not.
  const [softMsg, setSoftMsg] = useState('');

  const [deleteItem, setDeleteItem] = useState(null);

  // ── Data subscriptions ───────────────────────────────────────────
  useEffect(() => {
    if (!live) {
      setIncomes([...DEV_FINANCE_INCOME]);
      setExpenses([...DEV_FINANCE_EXPENSES]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubs = [
      onSnapshot(
        collection(db, 'financeIncome'),
        snap => { setIncomes(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoading(false); },
        err => { console.error(err); setLoadError(`Income — ${financeErrorText(err)}`); setLoading(false); }
      ),
      onSnapshot(
        collection(db, 'financeExpenses'),
        snap => { setExpenses(snap.docs.map(d => ({ id: d.id, ...d.data() }))); },
        err => { console.error(err); setLoadError(`Expenses — ${financeErrorText(err)}`); }
      ),
    ];
    return () => unsubs.forEach(u => u());
  }, [live]);

  // ── Load / seed expense categories ───────────────────────────────
  useEffect(() => {
    if (!live) {
      setCategories(defaultExpenseCategories());
      return;
    }
    let mounted = true;
    getDoc(doc(db, 'settings', SETTINGS_DOC_ID))
      .then(snap => {
        if (!mounted) return;
        if (snap.exists() && Array.isArray(snap.data().expenseCategories)) {
          setCategories(snap.data().expenseCategories);
        } else {
          // Seed the settings doc with defaults so admins can add to it later.
          setDoc(doc(db, 'settings', SETTINGS_DOC_ID), {
            expenseCategories: defaultExpenseCategories(),
            updatedAt: serverTimestamp(),
          }, { merge: true }).catch(() => {});
        }
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, [live]);

  // ── Derived values ───────────────────────────────────────────────
  const toMs = (t) => {
    if (!t) return 0;
    if (typeof t === 'object') {
      if (t.seconds) return t.seconds * 1000;
      if (t.toMillis) return t.toMillis();
    }
    return new Date(t).getTime() || 0;
  };

  const availableYears = useMemo(() => {
    const set = new Set([todayISO().slice(0, 4)]);
    incomes.forEach(x => { const y = String(x.date || '').slice(0, 4); if (y) set.add(y); });
    expenses.forEach(x => { const y = String(x.date || '').slice(0, 4); if (y) set.add(y); });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [incomes, expenses]);

  const periodLabel = periodMode === 'month'
    ? monthLabel(month)
    : periodMode === 'year'
      ? `Year ${year}`
      : 'All Time';

  const byPeriod = (list) => {
    let rows = [...list];
    if (periodMode === 'month' && month) {
      rows = rows.filter(x => (x.date || '').slice(0, 7) === month);
    } else if (periodMode === 'year' && year) {
      rows = rows.filter(x => (x.date || '').slice(0, 4) === year);
    }
    return rows.sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      toMs(b.createdAt) - toMs(a.createdAt)
    );
  };

  const periodIncome = useMemo(() => byPeriod(incomes), [incomes, periodMode, month, year]);
  const periodExpenses = useMemo(() => byPeriod(expenses), [expenses, periodMode, month, year]);

  const qLower = searchQ.trim().toLowerCase();
  const filteredIncome = useMemo(() => periodIncome.filter(i => {
    if (tab === 'income' && catFilter === 'auto' && i.type !== 'auto') return false;
    if (tab === 'income' && catFilter === 'manual' && i.type !== 'manual') return false;
    if (!qLower) return true;
    return [i.source, i.clientName, i.clientCompany, i.category, i.method, i.status, i.remark, i.recordedBy]
      .join(' ').toLowerCase().includes(qLower);
  }), [periodIncome, qLower, tab, catFilter]);

  const filteredExpenses = useMemo(() => periodExpenses.filter(x => {
    if (tab === 'expenses' && catFilter !== 'All' && (x.category || 'Other') !== catFilter) return false;
    if (!qLower) return true;
    return [x.category, x.item, x.paidBy, x.paidTo, x.remark, x.recordedBy]
      .join(' ').toLowerCase().includes(qLower);
  }), [periodExpenses, qLower, tab, catFilter]);

  const combinedFeed = useMemo(() => {
    const inc = periodIncome.map(i => ({ ...i, _kind: 'income' }));
    const exp = periodExpenses.map(x => ({ ...x, _kind: 'expense' }));
    return [...inc, ...exp]
      .filter(r => {
        if (!qLower) return true;
        return [r.source, r.clientName, r.item, r.category, r.paidBy, r.paidTo, r.method, r.remark, r.recordedBy]
          .join(' ').toLowerCase().includes(qLower);
      })
      .sort((a, b) =>
        String(b.date || '').localeCompare(String(a.date || '')) ||
        toMs(b.createdAt) - toMs(a.createdAt)
      );
  }, [periodIncome, periodExpenses, qLower]);

  const totalIncome = periodIncome.reduce((s, i) => s + toInt(i.amount), 0);
  const autoIncome = periodIncome.filter(i => i.type === 'auto').reduce((s, i) => s + toInt(i.amount), 0);
  const manualIncome = periodIncome.filter(i => i.type === 'manual').reduce((s, i) => s + toInt(i.amount), 0);
  const totalExpense = periodExpenses.reduce((s, e) => s + toInt(e.amount), 0);
  const net = totalIncome - totalExpense;
  const marginPct = totalIncome > 0 ? Math.round((net / totalIncome) * 100) : 0;

  // Last six months, always from the full data set — the chart is the
  // context around whatever month the table is filtered to.
  const monthKeys = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    });
  }, []);

  const trend = useMemo(() => {
    const rows = monthKeys.map(k => {
      const inc = incomes.filter(x => (x.date || '').slice(0, 7) === k)
        .reduce((s, x) => s + toInt(x.amount), 0);
      const exp = expenses.filter(x => (x.date || '').slice(0, 7) === k)
        .reduce((s, x) => s + toInt(x.amount), 0);
      return { key: k, inc, exp };
    });
    return { rows, max: Math.max(1, ...rows.map(r => Math.max(r.inc, r.exp))) };
  }, [incomes, expenses, monthKeys]);

  const expenseByCategory = useMemo(() => {
    const map = {};
    periodExpenses.forEach(x => {
      const k = x.category || 'Other';
      map[k] = (map[k] || 0) + toInt(x.amount);
    });
    const list = Object.entries(map).sort((a, b) => b[1] - a[1]);
    return { list, total: list.reduce((s, [, v]) => s + v, 0) };
  }, [periodExpenses]);

  const netColor = net >= 0 ? C.green : C.red;
  const inPct = totalIncome + totalExpense > 0
    ? Math.round((totalIncome / (totalIncome + totalExpense)) * 100)
    : 50;

  // ── Helpers ──────────────────────────────────────────────────────
  const money = (n) => formatLKR(n);
  const resetIncomeForm = () => {
    setEditingIncomeId(null);
    setIncomeForm({ date: todayISO(), source: '', category: '', method: 'Bank Transfer', receivedBy: 'Admin', amount: '', remark: '' });
  };
  const resetExpenseForm = () => {
    setEditingExpenseId(null);
    setExpenseForm({ date: todayISO(), category: '', item: '', paidBy: 'Admin', paidTo: '', quantity: '', unitPrice: '', amount: '', remark: '' });
  };

  const openEditIncome = (i) => {
    setEditingIncomeId(i.id);
    setIncomeForm({
      date: i.date || todayISO(),
      source: i.source || i.clientName || '',
      category: i.category || '',
      method: i.method || 'Bank Transfer',
      receivedBy: formatAdminName(i.recordedBy) || 'Admin',
      amount: String(toInt(i.amount) || ''),
      remark: i.remark || '',
    });
    setFormError('');
    setOpenIncome(true);
  };

  const openEditExpense = (x) => {
    setEditingExpenseId(x.id);
    setExpenseForm({
      date: x.date || todayISO(),
      category: x.category || '',
      item: x.item || '',
      paidBy: formatAdminName(x.paidBy || x.recordedBy) || 'Admin',
      paidTo: x.paidTo || '',
      quantity: x.quantity ? String(x.quantity) : '',
      unitPrice: x.unitPrice ? String(x.unitPrice) : '',
      amount: String(toInt(x.amount) || ''),
      remark: x.remark || '',
    });
    setFormError('');
    setOpenExpense(true);
  };

  // ── Monthly & Yearly PDF Reports ─────────────────────────────────
  const exportMonthlyReport = () => {
    const targetMonth = month || todayISO().slice(0, 7);
    const mInc = incomes.filter(x => (x.date || '').slice(0, 7) === targetMonth)
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const mExp = expenses.filter(x => (x.date || '').slice(0, 7) === targetMonth)
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const incTot = mInc.reduce((s, r) => s + toInt(r.amount), 0);
    const expTot = mExp.reduce((s, r) => s + toInt(r.amount), 0);
    const netTot = incTot - expTot;
    const margin = incTot > 0 ? Math.round((netTot / incTot) * 100) : 0;

    saveTablePdf({
      filename: `SMART-Finance-Monthly-${targetMonth}.pdf`,
      title: `Monthly Finance Report — ${monthLabel(targetMonth)}`,
      subtitle: 'Income, Expenses & Net Position Breakdown',
      meta: [`Period: ${monthLabel(targetMonth)}`, `Income Entries: ${mInc.length}   |   Expense Entries: ${mExp.length}`],
      generatedBy: adminName,
      orientation: 'landscape',
      summary: [
        { label: 'Total Income', value: money(incTot) },
        { label: 'Total Expenses', value: money(expTot) },
        { label: netTot >= 0 ? 'Net Profit' : 'Net Loss', value: money(netTot) },
        { label: 'Profit Margin', value: `${margin}%` },
      ],
      sections: [
        {
          heading: `Income (${mInc.length}) — ${money(incTot)}`,
          columns: [
            { header: 'Date', width: 70 },
            { header: 'Client / Source', width: 140 },
            { header: 'Category / Status', width: 95 },
            { header: 'Method', width: 80 },
            { header: 'Received By', width: 70 },
            { header: 'Amount', width: 85, align: 'right' },
            { header: 'Remark', width: 150 },
          ],
          rows: mInc.length ? mInc.map(r => [
            fmtDate(r.date),
            r.source || r.clientName || '—',
            `${r.category || '—'} (${r.status || 'Received'})`,
            r.method || (r.type === 'auto' ? 'Auto' : 'Manual'),
            formatAdminName(r.recordedBy),
            money(r.amount),
            r.remark || '—',
          ]) : [['—', 'No income recorded for this month', '—', '—', '—', 'LKR 0', '—']],
        },
        {
          heading: `Expenses (${mExp.length}) — ${money(expTot)}`,
          columns: [
            { header: 'Date', width: 70 },
            { header: 'Category', width: 90 },
            { header: 'Item / Description', width: 130 },
            { header: 'Paid By (Who)', width: 85 },
            { header: 'Paid To (Where)', width: 95 },
            { header: 'Amount', width: 85, align: 'right' },
            { header: 'Remark', width: 135 },
          ],
          rows: mExp.length ? mExp.map(r => [
            fmtDate(r.date),
            r.category || 'Other',
            r.item || '—',
            formatAdminName(r.paidBy || r.recordedBy),
            r.paidTo || '—',
            money(r.amount),
            r.remark || '—',
          ]) : [['—', '—', 'No expenses recorded for this month', '—', '—', 'LKR 0', '—']],
        },
      ],
    });
  };

  const exportYearlyReport = () => {
    const targetYear = year || todayISO().slice(0, 4);
    const yInc = incomes.filter(x => (x.date || '').slice(0, 4) === targetYear)
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const yExp = expenses.filter(x => (x.date || '').slice(0, 4) === targetYear)
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    const incTot = yInc.reduce((s, r) => s + toInt(r.amount), 0);
    const expTot = yExp.reduce((s, r) => s + toInt(r.amount), 0);
    const netTot = incTot - expTot;
    const margin = incTot > 0 ? Math.round((netTot / incTot) * 100) : 0;

    const monthlyRows = Array.from({ length: 12 }, (_, idx) => {
      const mKey = `${targetYear}-${String(idx + 1).padStart(2, '0')}`;
      const mIn = yInc.filter(r => (r.date || '').slice(0, 7) === mKey).reduce((s, r) => s + toInt(r.amount), 0);
      const mEx = yExp.filter(r => (r.date || '').slice(0, 7) === mKey).reduce((s, r) => s + toInt(r.amount), 0);
      const mNet = mIn - mEx;
      return [monthLabel(mKey), money(mIn), money(mEx), money(mNet), mIn > 0 ? `${Math.round((mNet / mIn) * 100)}%` : '—'];
    });

    saveTablePdf({
      filename: `SMART-Finance-Yearly-${targetYear}.pdf`,
      title: `Annual Finance Report — ${targetYear}`,
      subtitle: '12-Month Cash Flow Summary + Full Income & Expense Ledger',
      meta: [`Year: ${targetYear}`, `Income Entries: ${yInc.length}   |   Expense Entries: ${yExp.length}`],
      generatedBy: adminName,
      orientation: 'landscape',
      summary: [
        { label: `${targetYear} Income`, value: money(incTot) },
        { label: `${targetYear} Expenses`, value: money(expTot) },
        { label: netTot >= 0 ? 'Annual Net Profit' : 'Annual Net Loss', value: money(netTot) },
        { label: 'Annual Margin', value: `${margin}%` },
      ],
      sections: [
        {
          heading: `Month-by-Month Summary (${targetYear})`,
          columns: [
            { header: 'Month', width: 160 },
            { header: 'Income', width: 130, align: 'right' },
            { header: 'Expenses', width: 130, align: 'right' },
            { header: 'Net Profit / Loss', width: 140, align: 'right' },
            { header: 'Margin', width: 90, align: 'right' },
          ],
          rows: monthlyRows,
        },
        {
          heading: `All Income in ${targetYear} (${yInc.length})`,
          columns: [
            { header: 'Date', width: 70 },
            { header: 'Client / Source', width: 150 },
            { header: 'Method', width: 85 },
            { header: 'Received By', width: 75 },
            { header: 'Amount', width: 90, align: 'right' },
            { header: 'Remark', width: 180 },
          ],
          rows: yInc.length ? yInc.map(r => [
            fmtDate(r.date),
            r.source || r.clientName || '—',
            r.method || (r.type === 'auto' ? 'Auto' : 'Manual'),
            formatAdminName(r.recordedBy),
            money(r.amount),
            r.remark || '—',
          ]) : [['—', `No income recorded in ${targetYear}`, '—', '—', 'LKR 0', '—']],
        },
        {
          heading: `All Expenses in ${targetYear} (${yExp.length})`,
          columns: [
            { header: 'Date', width: 70 },
            { header: 'Category', width: 90 },
            { header: 'Item', width: 130 },
            { header: 'Paid By (Who)', width: 85 },
            { header: 'Paid To (Where)', width: 95 },
            { header: 'Amount', width: 85, align: 'right' },
            { header: 'Remark', width: 135 },
          ],
          rows: yExp.length ? yExp.map(r => [
            fmtDate(r.date),
            r.category || 'Other',
            r.item || '—',
            formatAdminName(r.paidBy || r.recordedBy),
            r.paidTo || '—',
            money(r.amount),
            r.remark || '—',
          ]) : [['—', '—', `No expenses recorded in ${targetYear}`, '—', '—', 'LKR 0', '—']],
        },
      ],
    });
  };

  const ensureCategory = async (cat) => {
    const trimmed = String(cat || '').trim();
    if (!trimmed || categories.includes(trimmed)) return { ok: true };
    const next = [...categories, trimmed];
    setCategories(next);
    if (live) {
      try {
        await setDoc(doc(db, 'settings', SETTINGS_DOC_ID), {
          expenseCategories: arrayUnion(trimmed),
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } catch (e) {
        console.error('category save failed', e);
        return { ok: false, reason: financeErrorText(e) };
      }
    }
    return { ok: true };
  };

  // ── Add / Edit manual income ─────────────────────────────────────
  const handleAddIncome = async (e) => {
    e.preventDefault();
    setFormError('');
    const amt = toInt(incomeForm.amount);
    if (!incomeForm.source.trim()) return setFormError('Source / client is required.');
    if (amt <= 0) return setFormError('Enter a valid amount greater than 0.');
    if (!incomeForm.date) return setFormError('Date is required.');

    setSaving(true);
    const payload = {
      type: 'manual',
      source: incomeForm.source.trim(),
      category: incomeForm.category.trim() || 'Other',
      method: incomeForm.method || 'Bank Transfer',
      status: 'Received',
      amount: amt,
      date: incomeForm.date,
      remark: incomeForm.remark.trim(),
      clientName: incomeForm.source.trim(),
      recordedBy: formatAdminName(incomeForm.receivedBy || adminName),
      recordedByEmail: adminEmail,
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingIncomeId) {
        if (live) {
          await updateDoc(doc(db, 'financeIncome', editingIncomeId), payload);
        } else {
          const idx = DEV_FINANCE_INCOME.findIndex(x => x.id === editingIncomeId);
          if (idx >= 0) DEV_FINANCE_INCOME[idx] = { ...DEV_FINANCE_INCOME[idx], ...payload, updatedAt: new Date() };
          setIncomes([...DEV_FINANCE_INCOME]);
        }
      } else {
        const newDoc = { ...payload, createdAt: serverTimestamp() };
        if (live) {
          await addDoc(collection(db, 'financeIncome'), newDoc);
        } else {
          const id = `dev-inc-${Date.now()}`;
          DEV_FINANCE_INCOME.unshift({ id, ...newDoc, createdAt: new Date(), updatedAt: new Date() });
          setIncomes([...DEV_FINANCE_INCOME]);
        }
      }
      setOpenIncome(false);
      resetIncomeForm();
    } catch (err) {
      console.error(err);
      setFormError(financeErrorText(err));
    } finally {
      setSaving(false);
    }
  };

  // ── Add / Edit expense ───────────────────────────────────────────
  const expenseAmount = () => expenseTotal({
    quantity: toInt(expenseForm.quantity),
    unitPrice: toInt(expenseForm.unitPrice),
    amount: toInt(expenseForm.amount),
  });

  const handleAddExpense = async (e) => {
    e.preventDefault();
    setFormError('');
    const cat = expenseForm.category.trim();
    const item = expenseForm.item.trim();
    const amt = expenseAmount();
    if (!cat) return setFormError('Category is required.');
    if (!item) return setFormError('Item / description is required.');
    if (amt <= 0) return setFormError('Enter a valid amount (or quantity × unit price).');
    if (!expenseForm.date) return setFormError('Date is required.');

    setSaving(true);
    const payload = {
      category: cat,
      item,
      paidBy: formatAdminName(expenseForm.paidBy || adminName),
      paidTo: expenseForm.paidTo.trim(),
      quantity: toInt(expenseForm.quantity) || null,
      unitPrice: toInt(expenseForm.unitPrice) || null,
      amount: amt,
      date: expenseForm.date,
      remark: expenseForm.remark.trim(),
      recordedBy: adminName,
      recordedByEmail: adminEmail,
      updatedAt: serverTimestamp(),
    };

    try {
      let catRes = { ok: true };
      if (editingExpenseId) {
        if (live) {
          await updateDoc(doc(db, 'financeExpenses', editingExpenseId), payload);
          catRes = await ensureCategory(cat);
        } else {
          const idx = DEV_FINANCE_EXPENSES.findIndex(x => x.id === editingExpenseId);
          if (idx >= 0) DEV_FINANCE_EXPENSES[idx] = { ...DEV_FINANCE_EXPENSES[idx], ...payload, updatedAt: new Date() };
          setExpenses([...DEV_FINANCE_EXPENSES]);
          catRes = await ensureCategory(cat);
        }
      } else {
        const newDoc = { ...payload, createdAt: serverTimestamp() };
        if (live) {
          await addDoc(collection(db, 'financeExpenses'), newDoc);
          catRes = await ensureCategory(cat);
        } else {
          const id = `dev-exp-${Date.now()}`;
          DEV_FINANCE_EXPENSES.unshift({ id, ...newDoc, createdAt: new Date(), updatedAt: new Date() });
          setExpenses([...DEV_FINANCE_EXPENSES]);
          catRes = await ensureCategory(cat);
        }
      }
      setSoftMsg(catRes.ok ? '' : `Expense saved. “${cat}” was not added to the shared category list — ${catRes.reason}`);
      setOpenExpense(false);
      resetExpenseForm();
    } catch (err) {
      console.error(err);
      setFormError(financeErrorText(err));
    } finally {
      setSaving(false);
    }
  };

  // ── Delete ───────────────────────────────────────────────────────
  const confirmDelete = (id, type) => setDeleteItem({ id, type });
  const handleDelete = async () => {
    if (!deleteItem) return;
    const { id, type } = deleteItem;
    try {
      if (live) {
        await deleteDoc(doc(db, type === 'income' ? 'financeIncome' : 'financeExpenses', id));
      } else {
        if (type === 'income') {
          const idx = DEV_FINANCE_INCOME.findIndex(x => x.id === id);
          if (idx >= 0) DEV_FINANCE_INCOME.splice(idx, 1);
          setIncomes([...DEV_FINANCE_INCOME]);
        } else {
          const idx = DEV_FINANCE_EXPENSES.findIndex(x => x.id === id);
          if (idx >= 0) DEV_FINANCE_EXPENSES.splice(idx, 1);
          setExpenses([...DEV_FINANCE_EXPENSES]);
        }
      }
    } catch (err) {
      console.error(err);
      setFormError(financeErrorText(err));
    } finally {
      setDeleteItem(null);
    }
  };

  // ── Render helpers ───────────────────────────────────────────────
  const TabButton = ({ id, label, icon: Icon, count }) => {
    const on = tab === id;
    const accent = id === 'income' ? C.green : id === 'expenses' ? C.red : C.cyan;
    return (
      <button
        onClick={() => { setTab(id); setCatFilter('All'); }}
        style={{
          padding: '7px 14px', borderRadius: 9, fontSize: 11.5, fontWeight: 800, cursor: 'pointer',
          display: 'flex', alignItems: 'center', gap: 6, border: '1px solid transparent',
          background: on ? `${accent}1f` : 'transparent',
          color: on ? accent : C.muted,
          boxShadow: on ? `0 0 16px ${accent}30, inset 0 0 0 1px ${accent}55` : 'none',
          transition: 'background 0.2s ease, color 0.2s ease, box-shadow 0.2s ease',
        }}
      >
        <Icon size={13} /> {label}
        <span style={{
          fontSize: 9.5, fontWeight: 800, padding: '1px 6px', borderRadius: 20,
          background: on ? `${accent}26` : 'rgba(145,160,188,0.14)', color: on ? accent : C.muted,
        }}>{count}</span>
      </button>
    );
  };

  // Tabs + search + category/type filter + Add buttons live in the records panel header.
  const RecordsHeader = () => (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
      padding: '12px 16px', borderBottom: `1px solid ${C.border}`,
      background: 'linear-gradient(180deg, rgba(14,35,80,0.55), rgba(6,17,43,0.15))',
    }}>
      <div style={{
        display: 'inline-flex', gap: 4, padding: 4, borderRadius: 12, flexWrap: 'wrap',
        background: 'rgba(4,13,31,0.72)', border: `1px solid ${C.border}`,
      }}>
        <TabButton id="all" label="Live Feed" icon={Activity} count={combinedFeed.length} />
        <TabButton id="income" label="Income" icon={TrendingUp} count={filteredIncome.length} />
        <TabButton id="expenses" label="Expenses" icon={ShoppingBag} count={filteredExpenses.length} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: '1 1 280px', justifyContent: 'flex-end' }}>
        <div style={{ position: 'relative', minWidth: 190, flex: '1 1 200px', maxWidth: 270 }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: C.muted }} />
          <input
            value={searchQ}
            onChange={e => setSearchQ(e.target.value)}
            placeholder="Search who, where, item, remark…"
            style={{
              width: '100%', boxSizing: 'border-box',
              background: 'rgba(10,24,56,0.85)', border: `1px solid ${C.border}`, borderRadius: 9,
              padding: '7px 11px 7px 30px', color: C.text, fontSize: 11.5, outline: 'none',
            }}
          />
        </div>

        {tab === 'expenses' && (
          <select
            value={catFilter}
            onChange={e => setCatFilter(e.target.value)}
            style={{
              background: 'rgba(10,24,56,0.85)', border: `1px solid ${C.border}`, borderRadius: 9,
              padding: '7px 10px', color: C.text, fontSize: 11.5, fontWeight: 700, outline: 'none',
            }}
          >
            <option value="All">All categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        )}

        {tab === 'income' && (
          <select
            value={catFilter}
            onChange={e => setCatFilter(e.target.value)}
            style={{
              background: 'rgba(10,24,56,0.85)', border: `1px solid ${C.border}`, borderRadius: 9,
              padding: '7px 10px', color: C.text, fontSize: 11.5, fontWeight: 700, outline: 'none',
            }}
          >
            <option value="All">All income</option>
            <option value="auto">Auto (Invoices)</option>
            <option value="manual">Manual entries</option>
          </select>
        )}

        <div style={{ display: 'flex', gap: 6 }}>
          <ERPBtn
            variant="success"
            onClick={() => { resetIncomeForm(); setFormError(''); setOpenIncome(true); }}
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
          >
            <Plus size={13} /> Income
          </ERPBtn>
          <ERPBtn
            onClick={() => { resetExpenseForm(); setFormError(''); setOpenExpense(true); }}
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
          >
            <Plus size={13} /> Expense
          </ERPBtn>
        </div>
      </div>
    </div>
  );

  const HighlightMoney = ({ children, color = C.green }) => (
    <span style={{
      fontWeight: 900, color,
      textShadow: `0 0 18px ${color}33`,
      animation: 'moneyPulse 2.2s ease-in-out infinite',
    }}>
      {children}
      <style>{`@keyframes moneyPulse { 0%,100% { text-shadow: 0 0 14px ${color}22; } 50% { text-shadow: 0 0 24px ${color}55; } }`}</style>
    </span>
  );

  const TypeBadge = ({ type }) => {
    const auto = type === 'auto';
    return (
      <span style={{
        fontSize: 9.5, fontWeight: 800, padding: '2px 9px', borderRadius: 20,
        background: auto ? 'rgba(0,217,255,0.10)' : 'rgba(139,92,246,0.12)',
        color: auto ? C.cyan : C.violet,
        border: `1px solid ${auto ? 'rgba(0,217,255,0.35)' : 'rgba(139,92,246,0.35)'}`,
      }}>{auto ? 'Auto' : 'Manual'}</span>
    );
  };

  const StatusBadge = ({ status }) => {
    const cfg =
      status === 'Full Paid' ? { color: C.green, bg: 'rgba(24,199,122,0.12)', border: 'rgba(24,199,122,0.35)' }
      : status === 'Advance Paid' ? { color: C.amber, bg: 'rgba(245,185,66,0.12)', border: 'rgba(245,185,66,0.35)' }
      : status === 'Balance Paid' || status === 'Part' ? { color: C.cyan, bg: 'rgba(0,217,255,0.10)', border: 'rgba(0,217,255,0.35)' }
      : { color: C.violet, bg: 'rgba(139,92,246,0.12)', border: 'rgba(139,92,246,0.35)' };
    return (
      <span style={{
        fontSize: 9.5, fontWeight: 800, padding: '2px 9px', borderRadius: 20,
        background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}`,
      }}>{status || 'Received'}</span>
    );
  };

  if (loading) {
    return (
      <div style={{ display:'flex', flexDirection:'column', gap:16, maxWidth:1320, margin:'0 auto' }}>
        <div style={{ padding:60, textAlign:'center', color:C.muted, fontSize:13 }}>Loading finance data…</div>
      </div>
    );
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16, width:'100%', maxWidth:1320, margin:'0 auto' }}>
      {loadError && (
        <div style={{
          display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px', borderRadius: 12,
          background: 'rgba(240,90,103,0.1)', border: '1px solid rgba(240,90,103,0.35)', color: C.red, fontSize: 12,
        }}>
          <AlertTriangle size={15} style={{ marginTop: 1, flexShrink: 0 }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <span style={{ fontWeight: 800 }}>{loadError}</span>
            <span style={{ fontSize: 11, color: C.subtle }}>
              The complete list of pending rules, and the command to deploy them, is in <strong style={{ color: C.cyan }}>{RULES_PAGE}</strong>.
            </span>
          </div>
        </div>
      )}

      {softMsg && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 11,
          background: 'rgba(245,185,66,0.1)', border: '1px solid rgba(245,185,66,0.35)', color: C.amber, fontSize: 11.5,
        }}>
          <AlertTriangle size={14} style={{ flexShrink: 0 }} /> {softMsg}
          <button onClick={() => setSoftMsg('')} style={{
            marginLeft: 'auto', background: 'transparent', border: 'none', color: C.amber,
            cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: '0 2px',
          }}>×</button>
        </div>
      )}

      <style>{`
        /* Bars are sized directly — no scale/width animation, so a background
           tab or a slow machine can never leave a value invisible. */
        .fin-month .fin-bar { transition: box-shadow .2s ease, filter .2s ease; }
        .fin-month:hover .fin-bar { box-shadow: 0 0 18px rgba(0,217,255,0.35); filter: brightness(1.15); }
        .fin-row  { transition: background .18s ease; }
        .fin-row:hover { background: rgba(0,102,255,0.09) !important; }
        @keyframes finLivePulse {
          0%, 100% { opacity: 1; box-shadow: 0 0 0 0 rgba(24,199,122,0.55); }
          50% { opacity: 0.7; box-shadow: 0 0 0 6px rgba(24,199,122,0); }
        }
      `}</style>

      {/* ── Live Tracker Toolbar & Period Switcher ─────────────────── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
        padding: '10px 14px', borderRadius: 14, background: 'rgba(6,17,43,0.78)', border: `1px solid ${C.border}`,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 20,
            background: 'rgba(24,199,122,0.12)', border: '1px solid rgba(24,199,122,0.35)',
            fontSize: 10, fontWeight: 900, color: C.green, letterSpacing: '0.08em',
          }}>
            <span style={{
              width: 7, height: 7, borderRadius: '50%', background: C.green,
              animation: 'finLivePulse 1.8s ease-in-out infinite',
            }} />
            LIVE TRACKER
          </span>

          <div style={{
            display: 'inline-flex', padding: 3, borderRadius: 10, gap: 3,
            background: 'rgba(4,13,31,0.75)', border: `1px solid ${C.border}`,
          }}>
            {[
              { id: 'month', label: 'Month' },
              { id: 'year',  label: 'Year' },
              { id: 'all',   label: 'All Time' },
            ].map(m => (
              <button key={m.id} onClick={() => setPeriodMode(m.id)} style={{
                padding: '5px 11px', borderRadius: 7, border: 'none', cursor: 'pointer',
                fontSize: 11, fontWeight: 800,
                background: periodMode === m.id ? 'rgba(0,102,255,0.28)' : 'transparent',
                color: periodMode === m.id ? C.cyan : C.muted,
              }}>{m.label}</button>
            ))}
          </div>

          {periodMode === 'month' && (
            <input
              type="month"
              value={month}
              onChange={e => setMonth(e.target.value)}
              style={{
                background: 'rgba(10,24,56,0.9)', border: `1px solid ${C.border}`, borderRadius: 9,
                padding: '6px 10px', color: C.text, fontSize: 11.5, fontWeight: 700, outline: 'none',
              }}
            />
          )}

          {periodMode === 'year' && (
            <select
              value={year}
              onChange={e => setYear(e.target.value)}
              style={{
                background: 'rgba(10,24,56,0.9)', border: `1px solid ${C.border}`, borderRadius: 9,
                padding: '6px 10px', color: C.text, fontSize: 11.5, fontWeight: 700, outline: 'none',
              }}
            >
              {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <ERPBtn size="sm" variant="secondary" onClick={exportMonthlyReport}>
            <Download size={12} /> Monthly Report PDF
          </ERPBtn>
          <ERPBtn size="sm" variant="secondary" onClick={exportYearlyReport}>
            <Calendar size={12} /> Yearly Report PDF
          </ERPBtn>
        </div>
      </div>

      {/* ── Net position hero ───────────────────────────────────────── */}
      <div style={{
        position: 'relative', overflow: 'hidden', borderRadius: 18,
        border: `1px solid ${C.border}`,
        background: 'linear-gradient(135deg, rgba(0,102,255,0.20) 0%, rgba(139,92,246,0.13) 45%, rgba(6,17,43,0.92) 100%)',
        boxShadow: '0 18px 46px rgba(0,0,0,0.45)',
      }}>
        <div style={{
          position: 'absolute', top: -90, right: -30, width: 250, height: 250, borderRadius: '50%',
          background: `radial-gradient(circle, ${netColor}55, transparent 70%)`, filter: 'blur(26px)', pointerEvents: 'none',
        }} />
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 1,
          background: `linear-gradient(90deg, transparent, ${C.cyan}66, transparent)` }} />

        <div style={{
          position: 'relative', padding: '18px 20px', display: 'flex', gap: 22, flexWrap: 'wrap',
          alignItems: 'center', justifyContent: 'space-between',
        }}>
          <div style={{ flex: '1 1 260px', minWidth: 250 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{
                width: 26, height: 26, borderRadius: 8, display: 'inline-flex', alignItems: 'center',
                justifyContent: 'center', background: 'rgba(0,217,255,0.12)', border: '1px solid rgba(0,217,255,0.35)',
              }}>
                <Wallet size={14} style={{ color: C.cyan }} />
              </span>
              <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.14em', textTransform: 'uppercase', color: C.cyan }}>
                {periodLabel}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 10 }}>
              <span style={{ fontSize: 30, fontWeight: 900, color: netColor, lineHeight: 1.1, textShadow: `0 0 28px ${netColor}55` }}>
                {money(net)}
              </span>
              <span style={{ fontSize: 11, fontWeight: 800, color: C.muted }}>
                {net >= 0 ? 'Net Profit' : 'Net Loss'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <FlowChip Icon={ArrowUpRight} color={C.green} value={money(totalIncome)} label="Money in" />
              <FlowChip Icon={ArrowDownRight} color={C.red} value={money(totalExpense)} label="Money out" />
              <FlowChip Icon={BarChart3} color={C.cyan} value={`${marginPct}%`} label="Margin" />
            </div>
          </div>

          <div style={{ flex: '1 1 280px', maxWidth: 380, minWidth: 260 }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', fontSize: 10, fontWeight: 800,
              textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 8,
            }}>
              <span style={{ color: C.green }}>In · {money(totalIncome)}</span>
              <span style={{ color: C.red }}>Out · {money(totalExpense)}</span>
            </div>
            <div style={{
              height: 12, borderRadius: 8, overflow: 'hidden', display: 'flex',
              background: 'rgba(4,13,31,0.7)', border: `1px solid ${C.border}`,
            }}>
              {totalIncome > 0 && (
                <div className="fin-barx" style={{ width: `${Math.max(3, inPct)}%`, background: 'linear-gradient(90deg, #18C77A, #00D9FF)', boxShadow: '0 0 14px rgba(24,199,122,0.4)' }} />
              )}
              {totalExpense > 0 && (
                <div className="fin-barx" style={{ width: `${Math.max(3, 100 - inPct)}%`, background: 'linear-gradient(90deg, #F5B942, #F05A67)', boxShadow: '0 0 14px rgba(240,90,103,0.35)' }} />
              )}
            </div>
            <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <MiniStat icon={RefreshCw} color={C.cyan} value={money(autoIncome)} label="Auto income" />
              <MiniStat icon={DollarSign} color={C.violet} value={money(manualIncome)} label="Manual income" />
            </div>
          </div>
        </div>
      </div>

      {/* ── Cash-flow trend + where the money went ──────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
        <ERPPanel>
          <ERPPanelHeader
            title="Cash flow — last 6 months"
            icon={<BarChart3 size={15} style={{ color: C.cyan }} />}
            action={
              <span style={{ display: 'inline-flex', gap: 10, fontSize: 9.5, fontWeight: 800, cursor: 'default' }}>
                <span style={{ color: C.green }}>● In</span>
                <span style={{ color: C.red }}>● Out</span>
              </span>
            }
          />
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: '14px 14px 12px' }}>
            {trend.rows.map(r => {
              const active = month === r.key;
              return (
                <button
                  key={r.key}
                  className="fin-month"
                  onClick={() => {
                    if (periodMode === 'month' && active) {
                      setPeriodMode('all');
                    } else {
                      setMonth(r.key);
                      setPeriodMode('month');
                    }
                  }}
                  title={`${monthLabel(r.key)} — in ${money(r.inc)} · out ${money(r.exp)}`}
                  style={{
                    flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7,
                    cursor: 'pointer', padding: '8px 2px 6px', borderRadius: 11,
                    background: active ? 'rgba(0,102,255,0.12)' : 'transparent',
                    border: `1px solid ${active ? 'rgba(0,102,255,0.45)' : 'transparent'}`,
                    transition: 'background 0.2s ease, border-color 0.2s ease',
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 88 }}>
                    <span className="fin-bar" style={{
                      width: 11, borderRadius: '5px 5px 0 0',
                      height: Math.max(r.inc ? 6 : 0, (r.inc / trend.max) * 88),
                      background: 'linear-gradient(180deg, #18C77A, rgba(24,199,122,0.25))',
                      boxShadow: '0 0 14px rgba(24,199,122,0.35)',
                    }} />
                    <span className="fin-bar" style={{
                      width: 11, borderRadius: '5px 5px 0 0',
                      height: Math.max(r.exp ? 6 : 0, (r.exp / trend.max) * 88),
                      background: 'linear-gradient(180deg, #F05A67, rgba(240,90,103,0.25))',
                      boxShadow: '0 0 14px rgba(240,90,103,0.3)',
                    }} />
                  </span>
                  <span style={{ fontSize: 9.5, fontWeight: 800, letterSpacing: '0.06em', color: active ? C.cyan : C.muted }}>
                    {monthShort(r.key)}
                  </span>
                </button>
              );
            })}
          </div>
        </ERPPanel>

        <ERPPanel>
          <ERPPanelHeader
            title="Expenses by category"
            icon={<PieChart size={15} style={{ color: C.red }} />}
            action={<span style={{ fontSize: 10, color: C.muted }}>{periodLabel}</span>}
          />
          {expenseByCategory.list.length === 0 ? (
            <div style={{ padding: '20px 18px', fontSize: 11.5, color: C.muted }}>
              No expenses in this period.
            </div>
          ) : (
            <div style={{ padding: '4px 0 8px', maxHeight: 190, overflowY: 'auto' }}>
              {expenseByCategory.list.slice(0, 8).map(([cat, val], idx) => (
                <div key={cat} style={{ padding: '8px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, marginBottom: 5 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cat}</span>
                    <span style={{ fontSize: 11.5, fontWeight: 900, color: C.red, whiteSpace: 'nowrap' }}>{money(val)}</span>
                  </div>
                  <div style={{ height: 7, borderRadius: 5, overflow: 'hidden', background: 'rgba(4,13,31,0.7)' }}>
                    <div className="fin-barx" style={{
                      height: '100%',
                      width: `${Math.max(4, (val / expenseByCategory.list[0][1]) * 100)}%`,
                      background: CAT_GRADIENTS[idx % CAT_GRADIENTS.length],
                    }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </ERPPanel>
      </div>

      {/* ── Records ─────────────────────────────────────────────────── */}
      {tab === 'all' && (
        <ERPPanel>
          <RecordsHeader />
          {combinedFeed.length === 0 ? (
            <ERPEmpty
              icon={Activity}
              title="No activity yet"
              sub={`Nothing recorded for ${periodLabel}.`}
              action={
                <div style={{ display: 'flex', gap: 8 }}>
                  <ERPBtn variant="success" onClick={() => { resetIncomeForm(); setOpenIncome(true); }}><Plus size={13} /> Add Income</ERPBtn>
                  <ERPBtn onClick={() => { resetExpenseForm(); setOpenExpense(true); }}><Plus size={13} /> Add Expense</ERPBtn>
                </div>
              }
            />
          ) : (
            <>
              <div className="erp-desktop-only" style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: 820, borderCollapse: 'collapse', fontSize: 11.5 }}>
                  <thead>
                    <tr style={{
                      background: 'linear-gradient(180deg, rgba(0,102,255,0.12), rgba(14,35,80,0.5))',
                      color: C.muted, textTransform: 'uppercase',
                      fontSize: 9.5, fontWeight: 800, letterSpacing: '0.1em',
                    }}>
                      <th style={{ padding: '9px 12px', textAlign: 'left' }}>Date</th>
                      <th style={{ padding: '9px 12px', textAlign: 'center' }}>Flow</th>
                      <th style={{ padding: '9px 12px', textAlign: 'left' }}>Who / Where</th>
                      <th style={{ padding: '9px 12px', textAlign: 'left' }}>Category / Method</th>
                      <th style={{ padding: '9px 12px', textAlign: 'right' }}>Amount</th>
                      <th style={{ padding: '9px 12px', textAlign: 'left' }}>Remark</th>
                      <th style={{ padding: '9px 12px', textAlign: 'center' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {combinedFeed.map((r, idx) => {
                      const isInc = r._kind === 'income';
                      return (
                        <tr key={`${r._kind}-${r.id}`} className="fin-row"
                          style={{ borderTop: `1px solid ${C.border}22`, background: idx % 2 ? 'rgba(14,35,80,0.28)' : 'transparent' }}
                        >
                          <td style={{ padding: '9px 12px', color: C.text, whiteSpace: 'nowrap', fontWeight: 700 }}>{fmtDate(r.date)}</td>
                          <td style={{ padding: '9px 12px', textAlign: 'center' }}>
                            <span style={{
                              display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 9.5, fontWeight: 800,
                              padding: '2px 9px', borderRadius: 20,
                              background: isInc ? 'rgba(24,199,122,0.12)' : 'rgba(240,90,103,0.12)',
                              color: isInc ? C.green : C.red,
                              border: `1px solid ${isInc ? 'rgba(24,199,122,0.35)' : 'rgba(240,90,103,0.35)'}`,
                            }}>
                              {isInc ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                              {isInc ? 'IN' : 'OUT'}
                            </span>
                          </td>
                          <td style={{ padding: '9px 12px', color: C.text }}>
                            {isInc ? (
                              <>
                                <div style={{ fontWeight: 700 }}>{r.source || r.clientName || '—'}</div>
                                <div style={{ fontSize: 10, color: C.muted }}>
                                  Received by: <strong style={{ color: C.subtle }}>{formatAdminName(r.recordedBy)}</strong>
                                  {r.clientCompany ? ` · ${r.clientCompany}` : ''}
                                </div>
                              </>
                            ) : (
                              <>
                                <div style={{ fontWeight: 700 }}>{r.item || '—'}</div>
                                <div style={{ fontSize: 10, color: C.muted }}>
                                  By: <strong style={{ color: C.subtle }}>{formatAdminName(r.paidBy || r.recordedBy)}</strong>
                                  {r.paidTo ? ` → ${r.paidTo}` : ''}
                                </div>
                              </>
                            )}
                          </td>
                          <td style={{ padding: '9px 12px', color: C.subtle }}>
                            <div>{r.category || '—'}</div>
                            {isInc && (r.method || r.status) && (
                              <div style={{ fontSize: 10, color: C.muted }}>{[r.method, r.status].filter(Boolean).join(' · ')}</div>
                            )}
                          </td>
                          <td style={{ padding: '9px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <HighlightMoney color={isInc ? C.green : C.red}>
                              {isInc ? '+' : '-'}{money(r.amount)}
                            </HighlightMoney>
                          </td>
                          <td style={{ padding: '9px 12px', color: C.amber, maxWidth: 230, wordBreak: 'break-word' }}>{r.remark || '—'}</td>
                          <td style={{ padding: '9px 12px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                            {(!isInc || r.type === 'manual') && (
                              <button onClick={() => isInc ? openEditIncome(r) : openEditExpense(r)} title="Edit record"
                                style={{ background: 'transparent', border: 'none', color: C.cyan, cursor: 'pointer', padding: 4, borderRadius: 6 }}>
                                <Pencil size={13} />
                              </button>
                            )}
                            <button onClick={() => confirmDelete(r.id, isInc ? 'income' : 'expense')} title="Delete record"
                              style={{ background: 'transparent', border: 'none', color: C.red, cursor: 'pointer', padding: 4, borderRadius: 6 }}>
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="erp-mobile-only">
                <div className="erp-mobile-cards">
                  {combinedFeed.map(r => {
                    const isInc = r._kind === 'income';
                    return (
                      <div key={`m-${r._kind}-${r.id}`} className="erp-mcard" style={{ borderLeft: `3.5px solid ${isInc ? C.green : C.red}` }}>
                        <div className="erp-mcard-row">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 800, color: C.text }}>
                              {isInc ? (r.source || r.clientName || '—') : (r.item || '—')}
                            </div>
                            <div style={{ fontSize: 10, color: C.muted }}>
                              {fmtDate(r.date)} · {r.category || '—'}{isInc && r.method ? ` · ${r.method}` : ''}
                            </div>
                          </div>
                          <div style={{ fontSize: 13.5, fontWeight: 900, color: isInc ? C.green : C.red, whiteSpace: 'nowrap' }}>
                            {isInc ? '+' : '-'}{money(r.amount)}
                          </div>
                        </div>
                        <div style={{ fontSize: 10.5, color: C.subtle }}>
                          {isInc
                            ? `Received by ${formatAdminName(r.recordedBy)}`
                            : `By ${formatAdminName(r.paidBy || r.recordedBy)}${r.paidTo ? ` → ${r.paidTo}` : ''}`}
                        </div>
                        {r.remark && <div style={{ fontSize: 10.5, color: C.amber }}>{r.remark}</div>}
                        <div className="erp-mcard-row" style={{ paddingTop: 5, borderTop: `1px solid ${C.border}40`, justifyContent: 'flex-end' }}>
                          {(!isInc || r.type === 'manual') && (
                            <ERPBtn size="sm" variant="secondary" onClick={() => isInc ? openEditIncome(r) : openEditExpense(r)}><Pencil size={11} /> Edit</ERPBtn>
                          )}
                          <ERPBtn size="sm" variant="danger" onClick={() => confirmDelete(r.id, isInc ? 'income' : 'expense')}><Trash2 size={11} /></ERPBtn>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </ERPPanel>
      )}

      {tab === 'income' && (
        <ERPPanel>
          <RecordsHeader />
          {filteredIncome.length === 0 ? (
            <ERPEmpty
              icon={TrendingUp}
              title="No income yet"
              sub={`Nothing recorded for ${periodLabel}.`}
              action={
                <ERPBtn onClick={() => { resetIncomeForm(); setOpenIncome(true); }}><Plus size={13} /> Add Manual Income</ERPBtn>
              }
            />
          ) : (
            <>
              <div className="erp-desktop-only" style={{ overflowX:'auto' }}>
                <table style={{ width:'100%', minWidth:840, borderCollapse:'collapse', fontSize:11.5 }}>
                  <thead>
                    <tr style={{
                      background: 'linear-gradient(180deg, rgba(0,102,255,0.12), rgba(14,35,80,0.5))',
                      color: C.muted, textTransform: 'uppercase',
                      fontSize: 9.5, fontWeight: 800, letterSpacing: '0.1em',
                    }}>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Date</th>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Source / Client</th>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Method & Receiver</th>
                      <th style={{ padding:'9px 12px', textAlign:'right' }}>Amount</th>
                      <th style={{ padding:'9px 12px', textAlign:'center' }}>Type</th>
                      <th style={{ padding:'9px 12px', textAlign:'center' }}>Status</th>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Remark</th>
                      <th style={{ padding:'9px 12px', textAlign:'center' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredIncome.map((i, idx) => (
                      <tr key={i.id} className="fin-row"
                        style={{ borderTop: `1px solid ${C.border}22`, background: idx % 2 ? 'rgba(14,35,80,0.28)' : 'transparent' }}
                      >
                        <td style={{ padding:'9px 12px', color:C.text, whiteSpace:'nowrap', fontWeight:700 }}>{fmtDate(i.date)}</td>
                        <td style={{ padding:'9px 12px', color:C.text }}>
                          <div style={{ fontWeight:700 }}>{i.source || i.clientName || '—'}</div>
                          <div style={{ fontSize:10, color:C.muted }}>{i.clientCompany || i.category || '—'}</div>
                        </td>
                        <td style={{ padding:'9px 12px', color:C.subtle }}>
                          <div>{i.method || (i.type === 'auto' ? 'Invoice / Receipt' : 'Manual')}</div>
                          <div style={{ fontSize:10, color:C.muted }}>By: {formatAdminName(i.recordedBy)}</div>
                        </td>
                        <td style={{ padding:'9px 12px', textAlign:'right' }}>
                          <HighlightMoney>{money(i.amount)}</HighlightMoney>
                        </td>
                        <td style={{ padding:'9px 12px', textAlign:'center' }}><TypeBadge type={i.type} /></td>
                        <td style={{ padding:'9px 12px', textAlign:'center' }}><StatusBadge status={i.status} /></td>
                        <td style={{ padding:'9px 12px', color:C.amber, maxWidth:220, wordBreak:'break-word' }}>{i.remark || '—'}</td>
                        <td style={{ padding:'9px 12px', textAlign:'center', whiteSpace:'nowrap' }}>
                          {i.type === 'manual' && (
                            <button onClick={() => openEditIncome(i)} title="Edit income record"
                              style={{ background:'transparent', border:'none', color:C.cyan, cursor:'pointer', padding:4, borderRadius:6 }}>
                              <Pencil size={13} />
                            </button>
                          )}
                          <button onClick={() => confirmDelete(i.id, 'income')} title="Delete income record"
                            style={{ background:'transparent', border:'none', color:C.red, cursor:'pointer', padding:4, borderRadius:6 }}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="erp-mobile-only">
                <div className="erp-mobile-cards">
                  {filteredIncome.map(i => (
                    <div key={`mi-${i.id}`} className="erp-mcard" style={{ borderLeft: `3.5px solid ${C.green}` }}>
                      <div className="erp-mcard-row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 800, color: C.text }}>{i.source || i.clientName || '—'}</div>
                          <div style={{ fontSize: 10, color: C.muted }}>{fmtDate(i.date)} · {i.method || '—'}</div>
                        </div>
                        <div style={{ fontSize: 13.5, fontWeight: 900, color: C.green }}>{money(i.amount)}</div>
                      </div>
                      <div className="erp-mcard-row" style={{ fontSize: 10.5 }}>
                        <span style={{ color: C.subtle }}>By: {formatAdminName(i.recordedBy)}</span>
                        <div style={{ display: 'flex', gap: 5 }}><TypeBadge type={i.type} /><StatusBadge status={i.status} /></div>
                      </div>
                      {i.remark && <div style={{ fontSize: 10.5, color: C.amber }}>{i.remark}</div>}
                      <div className="erp-mcard-row" style={{ paddingTop: 5, borderTop: `1px solid ${C.border}40`, justifyContent: 'flex-end' }}>
                        {i.type === 'manual' && (
                          <ERPBtn size="sm" variant="secondary" onClick={() => openEditIncome(i)}><Pencil size={11} /> Edit</ERPBtn>
                        )}
                        <ERPBtn size="sm" variant="danger" onClick={() => confirmDelete(i.id, 'income')}><Trash2 size={11} /></ERPBtn>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </ERPPanel>
      )}

      {tab === 'expenses' && (
        <ERPPanel>
          <RecordsHeader />
          {filteredExpenses.length === 0 ? (
            <ERPEmpty
              icon={ShoppingBag}
              title="No expenses yet"
              sub={`Nothing recorded for ${periodLabel}.`}
              action={
                <ERPBtn onClick={() => { resetExpenseForm(); setOpenExpense(true); }}><Plus size={13} /> Add Expense</ERPBtn>
              }
            />
          ) : (
            <>
              <div className="erp-desktop-only" style={{ overflowX:'auto' }}>
                <table style={{ width:'100%', minWidth:840, borderCollapse:'collapse', fontSize:11.5 }}>
                  <thead>
                    <tr style={{
                      background: 'linear-gradient(180deg, rgba(240,90,103,0.12), rgba(14,35,80,0.5))',
                      color: C.muted, textTransform: 'uppercase',
                      fontSize: 9.5, fontWeight: 800, letterSpacing: '0.1em',
                    }}>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Date</th>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Category</th>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Item</th>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Paid By / Where</th>
                      <th style={{ padding:'9px 12px', textAlign:'center' }}>Qty</th>
                      <th style={{ padding:'9px 12px', textAlign:'right' }}>Amount</th>
                      <th style={{ padding:'9px 12px', textAlign:'left' }}>Remark</th>
                      <th style={{ padding:'9px 12px', textAlign:'center' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredExpenses.map((x, idx) => (
                      <tr key={x.id} className="fin-row"
                        style={{ borderTop: `1px solid ${C.border}22`, background: idx % 2 ? 'rgba(14,35,80,0.28)' : 'transparent' }}
                      >
                        <td style={{ padding:'9px 12px', color:C.text, whiteSpace:'nowrap', fontWeight:700 }}>{fmtDate(x.date)}</td>
                        <td style={{ padding:'9px 12px' }}>
                          <span style={{
                            fontSize:10, fontWeight:800, padding:'3px 9px', borderRadius:20,
                            background:'rgba(240,90,103,0.12)', color:C.red, border:'1px solid rgba(240,90,103,0.3)',
                            whiteSpace:'nowrap',
                          }}>{x.category}</span>
                        </td>
                        <td style={{ padding:'9px 12px', color:C.subtle, wordBreak:'break-word', fontWeight:700 }}>{x.item}</td>
                        <td style={{ padding:'9px 12px', color:C.subtle }}>
                          <div>By: <strong style={{ color:C.text }}>{formatAdminName(x.paidBy || x.recordedBy)}</strong></div>
                          {x.paidTo && <div style={{ fontSize:10, color:C.cyan }}>To: {x.paidTo}</div>}
                        </td>
                        <td style={{ padding:'9px 12px', textAlign:'center', color:C.muted }}>{x.quantity || '—'}</td>
                        <td style={{ padding:'9px 12px', textAlign:'right' }}>
                          <HighlightMoney color={C.red}>{money(x.amount)}</HighlightMoney>
                        </td>
                        <td style={{ padding:'9px 12px', color:C.amber, maxWidth:240, wordBreak:'break-word' }}>{x.remark || '—'}</td>
                        <td style={{ padding:'9px 12px', textAlign:'center', whiteSpace:'nowrap' }}>
                          <button onClick={() => openEditExpense(x)} title="Edit expense record"
                            style={{ background:'transparent', border:'none', color:C.cyan, cursor:'pointer', padding:4, borderRadius:6 }}>
                            <Pencil size={13} />
                          </button>
                          <button onClick={() => confirmDelete(x.id, 'expense')} title="Delete expense record"
                            style={{ background:'transparent', border:'none', color:C.red, cursor:'pointer', padding:4, borderRadius:6 }}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="erp-mobile-only">
                <div className="erp-mobile-cards">
                  {filteredExpenses.map(x => (
                    <div key={`mx-${x.id}`} className="erp-mcard" style={{ borderLeft: `3.5px solid ${C.red}` }}>
                      <div className="erp-mcard-row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 800, color: C.text }}>{x.item}</div>
                          <div style={{ fontSize: 10, color: C.muted }}>{fmtDate(x.date)} · {x.category}</div>
                        </div>
                        <div style={{ fontSize: 13.5, fontWeight: 900, color: C.red }}>{money(x.amount)}</div>
                      </div>
                      <div style={{ fontSize: 10.5, color: C.subtle }}>
                        By: <strong style={{ color: C.text }}>{formatAdminName(x.paidBy || x.recordedBy)}</strong>
                        {x.paidTo ? <span style={{ color: C.cyan }}> → {x.paidTo}</span> : ''}
                      </div>
                      {x.remark && <div style={{ fontSize: 10.5, color: C.amber }}>{x.remark}</div>}
                      <div className="erp-mcard-row" style={{ paddingTop: 5, borderTop: `1px solid ${C.border}40`, justifyContent: 'flex-end' }}>
                        <ERPBtn size="sm" variant="secondary" onClick={() => openEditExpense(x)}><Pencil size={11} /> Edit</ERPBtn>
                        <ERPBtn size="sm" variant="danger" onClick={() => confirmDelete(x.id, 'expense')}><Trash2 size={11} /></ERPBtn>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </ERPPanel>
      )}

      {/* Add / Edit Manual Income — Frosted Glass Slide-Over Drawer (Video 4 UX) */}
      <ERPSlideDrawer
        isOpen={!!openIncome}
        title={editingIncomeId ? 'Edit Income Record' : 'Add Manual Income'}
        subtitle="Live Income Tracker · Record investment, refund, or client payment"
        onClose={() => { setOpenIncome(false); resetIncomeForm(); setFormError(''); }}
        width={480}
      >
        <form onSubmit={handleAddIncome} style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{
            padding:'14px 16px', borderRadius:14,
            background:'linear-gradient(135deg, rgba(24,199,122,0.16), rgba(0,102,255,0.08))',
            border:'1px solid rgba(24,199,122,0.35)',
          }}>
            <div style={{ fontSize:10, fontWeight:700, color:C.green, textTransform:'uppercase', letterSpacing:0.7 }}>Income Amount</div>
            <div style={{ fontSize:24, fontWeight:900, color:'#fff', marginTop:2 }}>{money(incomeForm.amount || 0)}</div>
            <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginTop:10 }}>
              {[5000, 10000, 25000, 50000].map(preset => (
                <button key={preset} type="button" onClick={() => setIncomeForm(p => ({ ...p, amount: String(preset) }))}
                  style={{
                    padding:'4px 10px', borderRadius:8, fontSize:10.5, fontWeight:700, cursor:'pointer',
                    background: Number(incomeForm.amount) === preset ? '#18C77A' : 'rgba(4,13,31,0.55)',
                    color: Number(incomeForm.amount) === preset ? '#041224' : C.subtle,
                    border:`1px solid ${C.border}`,
                  }}>LKR {preset.toLocaleString()}</button>
              ))}
            </div>
          </div>
          {formError && (
            <div style={{ padding:'9px 12px', borderRadius:8, background:'rgba(240,90,103,0.1)', border:'1px solid rgba(240,90,103,0.3)', color:C.red, fontSize:12 }}>
              {formError}
            </div>
          )}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <ERPInput label="Date" type="date" required value={incomeForm.date} onChange={e => setIncomeForm(p => ({...p, date:e.target.value}))} />
            <ERPInput label="Amount (LKR)" type="number" required min={1} value={incomeForm.amount} onChange={e => setIncomeForm(p => ({...p, amount:e.target.value}))} />
          </div>
          <ERPInput label="Source / Client (Who paid)" placeholder="e.g. Trust investment, Refund, Client name" required value={incomeForm.source} onChange={e => setIncomeForm(p => ({...p, source:e.target.value}))} />
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <ERPSelect label="Category" value={incomeForm.category} onChange={e => setIncomeForm(p => ({...p, category:e.target.value}))} options={[{value:'',label:'Select…'}, ...INCOME_CATEGORIES.map(c => ({value:c,label:c}))]} />
            <ERPSelect label="Payment Method" value={incomeForm.method} onChange={e => setIncomeForm(p => ({...p, method:e.target.value}))} options={PAYMENT_METHODS.map(m => ({value:m,label:m}))} />
          </div>
          <ERPInput label="Received By" placeholder="e.g. Admin" value={incomeForm.receivedBy} onChange={e => setIncomeForm(p => ({...p, receivedBy:e.target.value}))} />
          <ERPTextarea label="Remark" placeholder="Purpose / extra details" value={incomeForm.remark} onChange={e => setIncomeForm(p => ({...p, remark:e.target.value}))} />
          <div style={{ display:'flex', justifyContent:'flex-end', gap:10, marginTop:4 }}>
            <ERPBtn type="button" variant="secondary" onClick={() => { setOpenIncome(false); resetIncomeForm(); setFormError(''); }}>Cancel</ERPBtn>
            <ERPBtn type="submit" variant="success" disabled={saving}>{saving ? 'Saving…' : (editingIncomeId ? 'Update Income' : 'Save Income')}</ERPBtn>
          </div>
        </form>
      </ERPSlideDrawer>

      {/* Add / Edit Expense — Frosted Glass Slide-Over Drawer (Video 4 UX) */}
      <ERPSlideDrawer
        isOpen={!!openExpense}
        title={editingExpenseId ? 'Edit Expense Record' : 'Add Expense'}
        subtitle="Expense Tracker · Record operational or project spend"
        onClose={() => { setOpenExpense(false); resetExpenseForm(); setFormError(''); }}
        width={500}
      >
        <form onSubmit={handleAddExpense} style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{
            padding:'14px 16px', borderRadius:14,
            background:'linear-gradient(135deg, rgba(240,90,103,0.16), rgba(0,102,255,0.08))',
            border:'1px solid rgba(240,90,103,0.35)',
          }}>
            <div style={{ fontSize:10, fontWeight:700, color:C.red, textTransform:'uppercase', letterSpacing:0.7 }}>Expense Amount</div>
            <div style={{ fontSize:24, fontWeight:900, color:'#fff', marginTop:2 }}>{money(expenseAmount() || expenseForm.amount || 0)}</div>
          </div>
          {formError && (
            <div style={{ padding:'9px 12px', borderRadius:8, background:'rgba(240,90,103,0.1)', border:'1px solid rgba(240,90,103,0.3)', color:C.red, fontSize:12 }}>
              {formError}
            </div>
          )}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <ERPInput label="Date" type="date" required value={expenseForm.date} onChange={e => setExpenseForm(p => ({...p, date:e.target.value}))} />
            <div>
              <label style={{ display:'block', fontSize:11, fontWeight:600, color:C.subtle, marginBottom:6 }}>
                Category <span style={{ color:C.red }}>*</span>
              </label>
              <input
                list="expense-cats"
                value={expenseForm.category}
                onChange={e => setExpenseForm(p => ({...p, category:e.target.value}))}
                placeholder="Type or pick a category"
                required
                style={{
                  width:'100%', background:'rgba(10,24,56,0.8)', border:`1px solid ${C.border}`,
                  borderRadius:10, padding:'9px 14px', color:C.text, fontSize:12, outline:'none', boxSizing:'border-box'
                }}
              />
              <datalist id="expense-cats">
                {categories.map(c => <option key={c} value={c} />)}
              </datalist>
            </div>
          </div>
          <ERPInput label="Item / Description" placeholder="e.g. A4 notebooks, WiFi router, Domain" required value={expenseForm.item} onChange={e => setExpenseForm(p => ({...p, item:e.target.value}))} />
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <ERPInput label="Paid By (Who spent)" placeholder="e.g. Admin, Director, Staff" value={expenseForm.paidBy} onChange={e => setExpenseForm(p => ({...p, paidBy:e.target.value}))} />
            <ERPInput label="Paid To / Where (Vendor)" placeholder="e.g. Namecheap, Anthropic, Dialog" value={expenseForm.paidTo} onChange={e => setExpenseForm(p => ({...p, paidTo:e.target.value}))} />
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:10 }}>
            <ERPInput label="Quantity" type="number" min={0} value={expenseForm.quantity} onChange={e => setExpenseForm(p => ({...p, quantity:e.target.value}))} />
            <ERPInput label="Unit Price (LKR)" type="number" min={0} value={expenseForm.unitPrice} onChange={e => setExpenseForm(p => ({...p, unitPrice:e.target.value}))} />
            <ERPInput label="Amount (LKR)" type="number" min={1} required value={expenseAmount() || expenseForm.amount} onChange={e => setExpenseForm(p => ({...p, amount:e.target.value, quantity:'', unitPrice:''}))} />
          </div>
          <ERPTextarea label="Remark" placeholder="Who used it / purpose" value={expenseForm.remark} onChange={e => setExpenseForm(p => ({...p, remark:e.target.value}))} />
          <div style={{ display:'flex', justifyContent:'flex-end', gap:10, marginTop:4 }}>
            <ERPBtn type="button" variant="secondary" onClick={() => { setOpenExpense(false); resetExpenseForm(); setFormError(''); }}>Cancel</ERPBtn>
            <ERPBtn type="submit" variant="danger" disabled={saving}>{saving ? 'Saving…' : (editingExpenseId ? 'Update Expense' : 'Save Expense')}</ERPBtn>
          </div>
        </form>
      </ERPSlideDrawer>

      {/* Delete confirm */}
      {deleteItem && (
        <ERPModal isOpen title="Delete finance record?" onClose={() => setDeleteItem(null)} width={420}>
          <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
            <div style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 12px', borderRadius:8, background:'rgba(240,90,103,0.1)', border:'1px solid rgba(240,90,103,0.3)', color:C.red, fontSize:12 }}>
              <AlertTriangle size={16} /> This permanently removes the {deleteItem.type} record.
            </div>
            <div style={{ display:'flex', justifyContent:'flex-end', gap:10 }}>
              <ERPBtn variant="secondary" onClick={() => setDeleteItem(null)}>Cancel</ERPBtn>
              <ERPBtn variant="danger" onClick={handleDelete}>Delete</ERPBtn>
            </div>
          </div>
        </ERPModal>
      )}
    </div>
  );
}
