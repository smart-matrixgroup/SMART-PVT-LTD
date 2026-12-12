import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { toMillis, formatWhen } from '../formatWhen';
import NotificationAlert from '../../components/NotificationAlert';
import {
  ERPStatCard, ERPPanel, ERPPanelHeader, ERPBadge, ERPBtn, C
} from '../components/ERPui';
import { rulesNotice } from '../rulesNotice';
import {
  Zap, ChevronLeft, ChevronRight, Calendar, Users, FolderKanban,
  Bell, Wallet, Receipt, FileText, UserCheck, Plus, Sparkles, TrendingUp,
  PieChart, BarChart3
} from 'lucide-react';

const COLORS = ['#0066FF', '#8B5CF6', '#18C77A', '#F5B942', '#F05A67', '#00D9FF'];
const EMPTY_STATS = { clients: 0, projects: 0, revenue: 'LKR 0', leads: 0 };

const fmtCompactLKR = v => {
  v = Number(v) || 0;
  if (v >= 1e6) return `LKR ${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `LKR ${(v / 1e3).toFixed(0)}K`;
  return `LKR ${v}`;
};
const initialsOf = name => (name || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
const chipColor = name => COLORS[(name || '').length % COLORS.length];

const buildActivity = (leadsList, projectsList) => {
  const items = [];
  leadsList.slice(0, 6).forEach(l => items.push({
    icon: '🔔', color: '#F5B942', time: formatWhen(l.createdAt),
    title: `New lead: ${l.name || 'Client'}`,
    sub: l.service || 'Website Inquiry',
    path: '/erp/leads',
  }));
  projectsList.slice(0, 6).forEach(p => {
    items.push({
      icon: p.status === 'Completed' ? '🎉' : '📁',
      color: p.status === 'Completed' ? '#18C77A' : '#0066FF',
      time: formatWhen(p.updatedAt || p.createdAt),
      title: p.status === 'Completed' ? `Completed: ${p.title}` : p.title,
      sub: p.clientName || 'Active Project',
      path: '/erp/projects',
    });
  });
  return items.sort((a, b) => toMillis(b.time) - toMillis(a.time)).slice(0, 8);
};

export default function ERPDashboard() {
  const navigate = useNavigate();
  const { isDevSession } = useAuth();
  const live = isFirebaseConfigured && !isDevSession;
  const [stats, setStats] = useState(EMPTY_STATS);
  const [projects, setProjects] = useState([]);
  const [leads, setLeads] = useState([]);
  const [staff, setStaff] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [activity, setActivity] = useState([]);
  const [returnedSheets, setReturnedSheets] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [tickerIdx, setTickerIdx] = useState(0);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 900);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!live) return;
    const unsubs = [];
    const onError = err => {
      console.error('Dashboard listener error', err);
      setLoadError(
        err.code === 'permission-denied'
          ? rulesNotice('Dashboard data')
          : (err.message || "Couldn't load dashboard data. Refresh the page to retry.")
      );
    };
    const map = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));

    unsubs.push(onSnapshot(collection(db, 'clients'), s => {
      setStats(p => ({ ...p, clients: s.size }));
      setLoadError('');
    }, onError));
    unsubs.push(onSnapshot(collection(db, 'projects'), s => {
      const list = map(s).filter(p => p.status !== 'deleted');
      setProjects(list);
      setStats(p => ({ ...p, projects: list.filter(x => x.status !== 'Completed' && x.status !== 'archived').length }));
    }, onError));
    unsubs.push(onSnapshot(collection(db, 'leads'), s => {
      const list = map(s).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
      setLeads(list);
      setStats(p => ({ ...p, leads: list.filter(l => l.status === 'New' || !l.status).length }));
    }, onError));
    unsubs.push(onSnapshot(collection(db, 'quotations'), s => {
      const total = map(s).reduce((sum, q) =>
        sum + (q.payments || []).reduce((s2, pay) => s2 + (Number(pay.amount) || 0), 0), 0);
      setStats(p => ({ ...p, revenue: fmtCompactLKR(total) }));
    }, onError));
    unsubs.push(onSnapshot(collection(db, 'staff'), s => {
      setStaff(map(s).filter(x => !x.deleted));
    }, onError));
    unsubs.push(onSnapshot(collection(db, 'workAssignments'), s => {
      setAssignments(map(s));
    }, onError));
    unsubs.push(onSnapshot(
      query(collection(db, 'reportRequests'), where('status', '==', 'Returned')),
      s => setReturnedSheets(s.size),
      () => {}
    ));

    return () => unsubs.forEach(u => u());
  }, [live]);

  useEffect(() => {
    if (live) setActivity(buildActivity(leads, projects));
  }, [live, leads, projects]);

  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' });
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';

  const activeProjects = projects
    .filter(p => p.status !== 'Completed' && p.status !== 'archived')
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  const visibleStaff = staff.slice(0, 6);

  const tickerItems = useMemo(() => {
    const items = [];
    if (stats.leads > 0) items.push({ badge: 'New', badgeColor: '#18C77A', text: `${stats.leads} new client lead(s) awaiting review`, path: '/erp/leads' });
    if (returnedSheets > 0) items.push({ badge: 'Review', badgeColor: '#00D9FF', text: `${returnedSheets} staff work sheet(s) returned for approval`, path: '/erp/staff?tab=updates' });
    if (activeProjects.length > 0) items.push({ badge: 'Active', badgeColor: '#8B5CF6', text: `${activeProjects[0].title} — ${activeProjects[0].completion || 0}% progress`, path: '/erp/projects' });
    items.push({ badge: 'Live', badgeColor: '#0066FF', text: `SMART ERP v2.0 — All modules synced with real-time Firestore`, path: '/erp/analytics' });
    return items;
  }, [stats.leads, returnedSheets, activeProjects]);

  const currentTicker = tickerItems[tickerIdx % Math.max(1, tickerItems.length)] || tickerItems[0];

  const projectSegments = useMemo(() => {
    const counts = {
      'In Progress': 0,
      'Advance Paid': 0,
      'Completed': 0,
      'Requirements': 0,
      'Other': 0,
    };
    projects.forEach(p => {
      if (p.status === 'In Progress') counts['In Progress']++;
      else if (p.status === 'advance_paid') counts['Advance Paid']++;
      else if (p.status === 'Completed') counts['Completed']++;
      else if (p.status === 'requirements_pending' || p.status === 'quotation_sent' || p.status === 'quotation_accepted') counts['Requirements']++;
      else if (p.status !== 'archived') counts['Other']++;
    });
    const palette = [
      { key: 'In Progress', color: '#0066FF' },
      { key: 'Advance Paid', color: '#8B5CF6' },
      { key: 'Completed', color: '#18C77A' },
      { key: 'Requirements', color: '#F5B942' },
      { key: 'Other', color: '#F05A67' },
    ];
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return { total, items: palette.map(p => ({ ...p, count: counts[p.key] || 0, pct: total ? Math.round((counts[p.key] / total) * 100) : 0 })) };
  }, [projects]);

  const adminAlerts = [
    stats.leads > 0 && {
      id: 'leads', icon: '🔔', accent: '#F5B942', count: stats.leads,
      title: 'New leads to review', body: 'Customer requests waiting in Leads',
      actionLabel: 'Open Leads', onAction: () => navigate('/erp/leads'),
    },
    returnedSheets > 0 && {
      id: 'sheets', icon: '📄', accent: '#00D9FF', count: returnedSheets,
      title: 'Work sheets returned by staff', body: 'Ready to review, approve or import',
      actionLabel: 'Review', onAction: () => navigate('/erp/staff?tab=updates'),
    },
  ].filter(Boolean);

  const donutRadius = 42;
  const donutCircumference = 2 * Math.PI * donutRadius;
  let donutOffset = 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

      {/* ── Row 1: Compact Live Updates Ticker ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        background: 'linear-gradient(90deg, rgba(16,32,74,0.88) 0%, rgba(8,19,46,0.92) 100%)',
        border: `1px solid ${C.border}`, borderRadius: 12, padding: '6px 10px',
        boxShadow: '0 4px 16px rgba(2,8,23,0.32)',
      }}>
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          padding: '4px 10px', borderRadius: 8, flexShrink: 0,
          background: 'linear-gradient(135deg, #6366F1, #8B5CF6)',
          color: '#fff', fontSize: 10.5, fontWeight: 800,
          boxShadow: '0 3px 12px rgba(139,92,246,0.35)',
        }}>
          <Zap size={12} /> Live Updates
        </div>
        <div
          onClick={() => currentTicker?.path && navigate(currentTicker.path)}
          style={{ flex: 1, minWidth: 160, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <span style={{ fontSize: 11.5, color: C.subtle, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {currentTicker?.text}
          </span>
          {currentTicker?.badge && (
            <span style={{
              fontSize: 9, fontWeight: 800, padding: '1px 7px', borderRadius: 99,
              background: `${currentTicker.badgeColor}22`, color: currentTicker.badgeColor,
              border: `1px solid ${currentTicker.badgeColor}45`, flexShrink: 0,
            }}>{currentTicker.badge}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" onClick={() => setTickerIdx(i => (i - 1 + tickerItems.length) % tickerItems.length)}
            aria-label="Previous update"
            style={{ width: 24, height: 24, borderRadius: 7, background: 'rgba(255,255,255,0.05)', border: `1px solid ${C.border}`, color: C.subtle, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <ChevronLeft size={13} />
          </button>
          <button type="button" onClick={() => setTickerIdx(i => (i + 1) % tickerItems.length)}
            aria-label="Next update"
            style={{ width: 24, height: 24, borderRadius: 7, background: 'rgba(255,255,255,0.05)', border: `1px solid ${C.border}`, color: C.subtle, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      {/* ── Row 2: Hero Banner (with Robot image & Greeting/Date) + Quick Actions ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '2.05fr 1fr', gap: 12 }}>
        {/* Hero Banner */}
        <div style={{
          background: 'linear-gradient(120deg, rgba(6,25,68,0.96) 0%, rgba(10,38,94,0.92) 55%, rgba(0,102,255,0.28) 100%)',
          border: '1px solid rgba(56,163,255,0.38)',
          borderRadius: 16, padding: isMobile ? '16px 14px' : '18px 22px',
          position: 'relative', overflow: 'hidden',
          minHeight: isMobile ? 'auto' : 168,
          boxShadow: '0 12px 30px rgba(0,50,160,0.24), inset 0 1px 0 rgba(255,255,255,0.1)',
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12,
        }}>
          {/* Right-side blended Robot image */}
          {!isMobile && (
            <div style={{
              position: 'absolute', right: 0, top: 0, bottom: 0, width: '48%',
              backgroundImage: 'url(/images/erp-hero-robo.jpg)',
              backgroundSize: 'cover',
              backgroundPosition: 'center 35%',
              pointerEvents: 'none',
            }}>
              <div style={{
                position: 'absolute', inset: 0,
                background: 'linear-gradient(90deg, rgba(9,33,84,1) 0%, rgba(9,33,84,0.55) 32%, rgba(9,33,84,0.1) 100%)',
              }} />
            </div>
          )}

          <div style={{ position: 'relative', zIndex: 2, maxWidth: isMobile ? '100%' : '62%' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 9px', borderRadius: 99, background: 'rgba(0,217,255,0.14)', border: '1px solid rgba(0,217,255,0.35)', fontSize: 9.5, fontWeight: 800, color: '#00D9FF', letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: 6 }}>
              <Sparkles size={10} /> SMART Pvt Ltd · ERP
            </div>
            <div style={{ fontSize: isMobile ? 20 : 25, fontWeight: 900, color: '#ffffff', letterSpacing: '-0.3px', lineHeight: 1.15 }}>
              {greet}, SMART Admin
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: '#CBD8EE', marginTop: 6 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Calendar size={12} style={{ color: C.cyan }} /> {today}
              </span>
              <span style={{ opacity: 0.4 }}>·</span>
              <span><strong style={{ color: '#18C77A' }}>{stats.leads} pending leads</strong> ready</span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', position: 'relative', zIndex: 2 }}>
            <ERPBtn size="sm" onClick={() => navigate('/erp/leads')} variant="primary">🔔 Leads ({stats.leads})</ERPBtn>
            <ERPBtn size="sm" onClick={() => navigate('/erp/clients')} variant="secondary">+ New Client</ERPBtn>
            <ERPBtn size="sm" onClick={() => navigate('/erp/finance')} variant="secondary">💰 Finance</ERPBtn>
          </div>
        </div>

        {/* Right slot: Quick Actions (6-tile grid replacing old Date/Greeting card) */}
        <ERPPanel style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <ERPPanelHeader title="Quick Actions" icon={Zap} />
          <div style={{ padding: '10px 12px', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, flex: 1 }}>
            {[
              { label: 'Client', icon: Plus, color: '#0066FF', path: '/erp/clients' },
              { label: 'Quote', icon: Receipt, color: '#18C77A', path: '/erp/quotations' },
              { label: 'Invoices', icon: FileText, color: '#8B5CF6', path: '/erp/invoices' },
              { label: 'Finance', icon: Wallet, color: '#F5B942', path: '/erp/finance' },
              { label: 'Staff', icon: UserCheck, color: '#00D9FF', path: '/erp/staff' },
              { label: 'Reports', icon: BarChart3, color: '#EC4899', path: '/erp/analytics' },
            ].map(act => (
              <button key={act.label} type="button" onClick={() => navigate(act.path)} style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                gap: 5, padding: '8px 6px', borderRadius: 11, cursor: 'pointer',
                background: 'rgba(13,30,68,0.68)', border: `1px solid ${C.border}`,
                color: C.text, fontSize: 10.5, fontWeight: 700, transition: 'all 0.15s ease',
              }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = `${act.color}88`; e.currentTarget.style.background = `${act.color}1C`; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.background = 'rgba(13,30,68,0.68)'; }}>
                <div style={{
                  width: 28, height: 28, borderRadius: 8,
                  background: `${act.color}24`, border: `1px solid ${act.color}55`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <act.icon size={14} style={{ color: act.color }} />
                </div>
                <span>{act.label}</span>
              </button>
            ))}
          </div>
        </ERPPanel>
      </div>

      {adminAlerts.length > 0 && (
        <NotificationAlert
          heading="Action items awaiting your review"
          sub="Tap a card to jump straight to it."
          items={adminAlerts}
        />
      )}

      {loadError && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '9px 12px', borderRadius: 10,
          background: 'rgba(240,90,103,0.1)', border: '1px solid rgba(240,90,103,0.35)',
          fontSize: 11, color: C.red, lineHeight: 1.4,
        }}>⚠️ {loadError}</div>
      )}

      {/* ── Row 3: Compact KPIs + Donut + Team Overview (Left) | Recent Activity moved UP (Right) ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '2.05fr 1fr', gap: 12, alignItems: 'stretch' }}>

        {/* Left Column */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          {/* 4 Compact Sparkline KPI Cards */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, minmax(0, 1fr))',
            gap: 10,
          }}>
            <ERPStatCard icon={Users} value={stats.clients} label="Active Clients" color="#0066FF" change="Live" onClick={() => navigate('/erp/clients')} />
            <ERPStatCard icon={FolderKanban} value={stats.projects} label="Active Projects" color="#18C77A" change={`${projects.length} total`} onClick={() => navigate('/erp/projects')} />
            <ERPStatCard icon={Bell} value={stats.leads} label="Pending Leads" color="#8B5CF6" change="Review" onClick={() => navigate('/erp/leads')} />
            <ERPStatCard icon={Wallet} value={stats.revenue} label="Total Revenue" color="#F5B942" change="Received" onClick={() => navigate('/erp/finance')} />
          </div>

          {/* 2 Panels Side-by-Side: Project Status Overview + Team Overview */}
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 12, flex: 1 }}>
            {/* Donut Chart */}
            <ERPPanel style={{ display: 'flex', flexDirection: 'column' }}>
              <ERPPanelHeader title="Project Status Overview" icon={PieChart} action={<span onClick={() => navigate('/erp/projects')}>View →</span>} />
              <div style={{ padding: '14px 14px', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', justifyContent: 'center', flex: 1 }}>
                <div style={{ position: 'relative', width: 112, height: 112, flexShrink: 0 }}>
                  <svg width="112" height="112" viewBox="0 0 112 112">
                    <circle cx="56" cy="56" r={donutRadius} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="13" />
                    {projectSegments.items.map(seg => {
                      if (!seg.count || !projectSegments.total) return null;
                      const len = (seg.count / projectSegments.total) * donutCircumference;
                      const el = (
                        <circle key={seg.key} cx="56" cy="56" r={donutRadius} fill="none"
                          stroke={seg.color} strokeWidth="13"
                          strokeDasharray={`${len} ${donutCircumference - len}`}
                          strokeDashoffset={-donutOffset}
                          transform="rotate(-90 56 56)"
                        />
                      );
                      donutOffset += len;
                      return el;
                    })}
                  </svg>
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <div style={{ fontSize: 9.5, color: C.muted, fontWeight: 600 }}>Projects</div>
                    <div style={{ fontSize: 20, fontWeight: 900, color: '#fff', lineHeight: 1.05 }}>{projectSegments.total}</div>
                  </div>
                </div>
                <div style={{ flex: 1, minWidth: 128, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {projectSegments.items.map(seg => (
                    <div key={seg.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: C.subtle }}>
                        <span style={{ width: 7, height: 7, borderRadius: '50%', background: seg.color }} />
                        {seg.key}
                      </span>
                      <span style={{ fontWeight: 800, color: '#fff' }}>
                        {seg.count} <span style={{ color: C.muted, fontWeight: 600, fontSize: 9.5 }}>({seg.pct}%)</span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </ERPPanel>

            {/* Team Overview (replaces Operations Distribution) */}
            <ERPPanel style={{ display: 'flex', flexDirection: 'column' }}>
              <ERPPanelHeader title="Team Overview" icon={UserCheck} action={<span onClick={() => navigate('/erp/staff')}>Manage →</span>} />
              <div style={{ flex: 1, maxHeight: 210, overflowY: 'auto' }}>
                {visibleStaff.length === 0 ? (
                  <div style={{ padding: '22px', textAlign: 'center', color: C.muted, fontSize: 11.5 }}>
                    No staff yet — add your team in Staff Management.
                  </div>
                ) : visibleStaff.map((s, i) => {
                  const open = assignments.filter(a => a.staffId === s.id && a.status !== 'Completed').length;
                  return (
                    <div key={s.id} style={{
                      display: 'flex', alignItems: 'center', gap: 9, padding: '8px 13px',
                      borderTop: i > 0 ? `1px solid ${C.border}` : 'none', cursor: 'pointer',
                    }}
                      onMouseEnter={e => e.currentTarget.style.background = 'rgba(0,102,255,0.06)'}
                      onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                      onClick={() => navigate('/erp/staff')}>
                      <div style={{
                        width: 28, height: 28, borderRadius: 8,
                        background: `linear-gradient(135deg, ${chipColor(s.name)}, ${chipColor(s.name)}99)`,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: '#fff', fontWeight: 800, fontSize: 10.5, flexShrink: 0,
                      }}>{initialsOf(s.name)}</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                        <div style={{ fontSize: 9.5, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.role || s.department || '—'}</div>
                      </div>
                      <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexShrink: 0 }}>
                        <ERPBadge status={s.status} size="sm" />
                        <span style={{ fontSize: 9.5, color: C.muted }}>{open}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </ERPPanel>
          </div>
        </div>

        {/* Right Column: Recent Activity moved UP */}
        <ERPPanel style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <ERPPanelHeader title="Recent Activity" icon={TrendingUp} action={<span onClick={() => navigate('/erp/leads')}>View All →</span>} />
          {activity.length === 0 ? (
            <div style={{ padding: '26px', textAlign: 'center', color: C.muted, fontSize: 12 }}>
              Nothing yet — activity appears as leads and projects come in.
            </div>
          ) : (
            <div style={{ flex: 1, maxHeight: isMobile ? 260 : 330, overflowY: 'auto' }}>
              {activity.map((a, i) => (
                <div key={i} onClick={() => a.path && navigate(a.path)} style={{
                  padding: '9px 13px', display: 'flex', gap: 9, alignItems: 'center',
                  borderTop: i > 0 ? `1px solid ${C.border}` : 'none', cursor: 'pointer',
                }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(0,102,255,0.06)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                  <div style={{
                    width: 28, height: 28, borderRadius: 9, flexShrink: 0,
                    background: `${a.color}22`, border: `1px solid ${a.color}45`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12,
                  }}>{a.icon}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</div>
                    <div style={{ fontSize: 9.5, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.sub}</div>
                  </div>
                  <span style={{ fontSize: 9, color: C.muted, flexShrink: 0 }}>{a.time}</span>
                </div>
              ))}
            </div>
          )}
        </ERPPanel>
      </div>
    </div>
  );
}
