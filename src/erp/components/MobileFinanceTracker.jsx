import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, onSnapshot } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { Wallet, X, ArrowUpRight, ArrowDownRight, ExternalLink } from 'lucide-react';
import { toInt, formatLKR, fmtDate, todayISO } from '../money';
import { formatAdminName } from '../utils/adminDisplay';
import { DEV_FINANCE_INCOME, DEV_FINANCE_EXPENSES } from '../finance/financeSync';
import { C } from './ERPui';

export default function MobileFinanceTracker() {
  const { isDevSession } = useAuth();
  const live = isFirebaseConfigured && !isDevSession;
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState('month'); // 'month' | 'year' | 'all'
  const [incomes, setIncomes] = useState([]);
  const [expenses, setExpenses] = useState([]);

  useEffect(() => {
    if (!live) {
      setIncomes([...DEV_FINANCE_INCOME]);
      setExpenses([...DEV_FINANCE_EXPENSES]);
      return;
    }
    const u1 = onSnapshot(collection(db, 'financeIncome'), snap => {
      setIncomes(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => {});
    const u2 = onSnapshot(collection(db, 'financeExpenses'), snap => {
      setExpenses(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => {});
    return () => { u1(); u2(); };
  }, [live]);

  const curMonth = todayISO().slice(0, 7);
  const curYear = todayISO().slice(0, 4);

  const { incList, expList, totalInc, totalExp, net, margin, feed } = useMemo(() => {
    const match = (d) => {
      const s = String(d || '');
      if (period === 'month') return s.slice(0, 7) === curMonth;
      if (period === 'year')  return s.slice(0, 4) === curYear;
      return true;
    };
    const inc = incomes.filter(x => match(x.date));
    const exp = expenses.filter(x => match(x.date));
    const tIn = inc.reduce((s, x) => s + toInt(x.amount), 0);
    const tEx = exp.reduce((s, x) => s + toInt(x.amount), 0);
    const n = tIn - tEx;
    const m = tIn > 0 ? Math.round((n / tIn) * 100) : 0;

    const toMs = (t) => {
      if (!t) return 0;
      if (typeof t === 'object') return (t.seconds || 0) * 1000;
      return new Date(t).getTime() || 0;
    };

    const combined = [
      ...inc.map(r => ({ ...r, _kind: 'in' })),
      ...exp.map(r => ({ ...r, _kind: 'out' })),
    ].sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || '')) ||
      toMs(b.createdAt) - toMs(a.createdAt)
    ).slice(0, 12);

    return { incList: inc, expList: exp, totalInc: tIn, totalExp: tEx, net: n, margin: m, feed: combined };
  }, [incomes, expenses, period, curMonth, curYear]);

  const netColor = net >= 0 ? C.green : C.red;

  return (
    <>
      <style>{`
        @keyframes mftGlow {
          0%, 100% { box-shadow: 0 0 0 0 rgba(24,199,122,0.55), 0 10px 26px rgba(0,217,255,0.35); transform: scale(1); }
          50%      { box-shadow: 0 0 0 10px rgba(24,199,122,0), 0 12px 32px rgba(24,199,122,0.55); transform: scale(1.04); }
        }
        @keyframes mftDot {
          0%, 100% { opacity: 1; }
          50%      { opacity: 0.35; }
        }
      `}</style>

      {/* WhatsApp-style floating live icon (mobile only) */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Live Finance Tracker"
        style={{
          position: 'fixed',
          right: 16,
          bottom: 84,
          zIndex: 95,
          width: 54,
          height: 54,
          borderRadius: '50%',
          border: '1.5px solid rgba(255,255,255,0.28)',
          background: 'linear-gradient(135deg, #18C77A 0%, #00B8D9 100%)',
          color: '#041226',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          animation: 'mftGlow 2.4s ease-in-out infinite',
        }}
      >
        <Wallet size={23} strokeWidth={2.3} />
        <span style={{
          position: 'absolute',
          top: 2,
          right: 2,
          width: 12,
          height: 12,
          borderRadius: '50%',
          background: '#22C55E',
          border: '2px solid #040D1F',
          animation: 'mftDot 1.4s ease-in-out infinite',
        }} />
      </button>

      {/* Neat Live Tracker Drawer / Sheet */}
      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 120,
            background: 'rgba(2, 8, 22, 0.78)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            padding: 12,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 440,
              maxHeight: '82vh',
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 20,
              overflow: 'hidden',
              background: 'linear-gradient(180deg, #091A3B 0%, #050E24 100%)',
              border: '1px solid rgba(0,217,255,0.28)',
              boxShadow: '0 24px 60px rgba(0,0,0,0.65)',
            }}
          >
            {/* Header */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '14px 16px', borderBottom: `1px solid ${C.border}`,
              background: 'rgba(0,102,255,0.12)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <span style={{
                  width: 30, height: 30, borderRadius: 9, display: 'inline-flex',
                  alignItems: 'center', justifyContent: 'center',
                  background: 'rgba(24,199,122,0.16)', border: '1px solid rgba(24,199,122,0.4)',
                }}>
                  <Wallet size={15} style={{ color: C.green }} />
                </span>
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 900, color: C.text, display: 'flex', alignItems: 'center', gap: 6 }}>
                    Live Finance Tracker
                    <span style={{
                      fontSize: 8.5, fontWeight: 900, padding: '1px 6px', borderRadius: 20,
                      background: 'rgba(24,199,122,0.18)', color: C.green, border: '1px solid rgba(24,199,122,0.4)',
                    }}>LIVE</span>
                  </div>
                  <div style={{ fontSize: 10, color: C.muted }}>
                    {incList.length} income · {expList.length} expenses
                  </div>
                </div>
              </div>
              <button onClick={() => setOpen(false)} style={{
                width: 30, height: 30, borderRadius: 9, border: `1px solid ${C.border}`,
                background: 'rgba(10,24,56,0.7)', color: C.muted, cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <X size={15} />
              </button>
            </div>

            {/* Body */}
            <div style={{ padding: '14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Period pills */}
              <div style={{
                display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4, padding: 3,
                borderRadius: 10, background: 'rgba(4,13,31,0.8)', border: `1px solid ${C.border}`,
              }}>
                {[
                  { id: 'month', label: 'This Month' },
                  { id: 'year',  label: `Year ${curYear}` },
                  { id: 'all',   label: 'All Time' },
                ].map(p => (
                  <button key={p.id} onClick={() => setPeriod(p.id)} style={{
                    padding: '6px 8px', borderRadius: 8, border: 'none', cursor: 'pointer',
                    fontSize: 11, fontWeight: 800,
                    background: period === p.id ? 'rgba(0,102,255,0.3)' : 'transparent',
                    color: period === p.id ? C.cyan : C.muted,
                  }}>{p.label}</button>
                ))}
              </div>

              {/* Net Balance + Income/Expense Cards */}
              <div style={{
                padding: '14px', borderRadius: 14,
                background: 'linear-gradient(135deg, rgba(0,102,255,0.16), rgba(24,199,122,0.08))',
                border: `1px solid ${C.border}`,
              }}>
                <div style={{ fontSize: 10, fontWeight: 800, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  {net >= 0 ? 'Net Profit' : 'Net Loss'} ({margin}% margin)
                </div>
                <div style={{ fontSize: 24, fontWeight: 900, color: netColor, marginTop: 2 }}>
                  {formatLKR(net)}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
                  <div style={{
                    padding: '9px 10px', borderRadius: 10,
                    background: 'rgba(24,199,122,0.1)', border: '1px solid rgba(24,199,122,0.3)',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 9.5, fontWeight: 800, color: C.green }}>
                      <ArrowUpRight size={12} /> INCOME
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 900, color: C.text, marginTop: 2 }}>
                      {formatLKR(totalInc)}
                    </div>
                  </div>
                  <div style={{
                    padding: '9px 10px', borderRadius: 10,
                    background: 'rgba(240,90,103,0.1)', border: '1px solid rgba(240,90,103,0.3)',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 9.5, fontWeight: 800, color: C.red }}>
                      <ArrowDownRight size={12} /> EXPENSE
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 900, color: C.text, marginTop: 2 }}>
                      {formatLKR(totalExp)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Recent Activity */}
              <div>
                <div style={{ fontSize: 10, fontWeight: 800, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                  Recent Entries
                </div>
                {feed.length === 0 ? (
                  <div style={{ padding: 18, textAlign: 'center', fontSize: 11.5, color: C.muted, borderRadius: 12, border: `1px solid ${C.border}` }}>
                    No entries in this period.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {feed.map(item => {
                      const isIn = item._kind === 'in';
                      return (
                        <div key={`${item._kind}-${item.id}`} style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                          padding: '9px 11px', borderRadius: 11,
                          background: 'rgba(10,24,56,0.65)', border: `1px solid ${C.border}`,
                        }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {isIn ? (item.source || item.clientName || 'Income') : (item.item || item.category || 'Expense')}
                            </div>
                            <div style={{ fontSize: 10, color: C.muted, marginTop: 1 }}>
                              {fmtDate(item.date)} · {isIn
                                ? (item.method || formatAdminName(item.recordedBy))
                                : `${formatAdminName(item.paidBy || item.recordedBy)}${item.paidTo ? ` → ${item.paidTo}` : ''}`}
                            </div>
                          </div>
                          <div style={{
                            fontSize: 12, fontWeight: 900, whiteSpace: 'nowrap',
                            color: isIn ? C.green : C.red,
                          }}>
                            {isIn ? '+' : '-'}{formatLKR(item.amount)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div style={{ padding: '10px 16px', borderTop: `1px solid ${C.border}`, background: 'rgba(4,13,31,0.85)' }}>
              <button
                onClick={() => { setOpen(false); navigate('/erp/finance'); }}
                style={{
                  width: '100%', padding: '10px 14px', borderRadius: 10, border: 'none', cursor: 'pointer',
                  background: 'linear-gradient(135deg, #0066FF, #00D9FF)', color: '#fff',
                  fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                }}
              >
                Open Full Finance & Reports <ExternalLink size={13} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
