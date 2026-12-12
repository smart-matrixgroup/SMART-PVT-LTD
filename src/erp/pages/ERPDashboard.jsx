import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { toMillis, formatWhen } from '../formatWhen';
import NotificationAlert from '../../components/NotificationAlert';
import {
  ERPStatCard, ERPPanel, ERPPanelHeader, ERPBadge,
  ERPBtn, ERPProgress, ERPAvatar, C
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
  leadsList.slice(0, 5).forEach(l => items.push({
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
  return items.sort((a, b) => toMillis(b.time) - toMillis(a.time)).slice(0, 7);
};

const APP_MODULES = [
  { icon: '🔔', label: 'Leads',        path: '/erp/leads',        color: '#F5B942', glow: '#F5B94240' },
  { icon: '👥', label: 'Clients',      path: '/erp/clients',      color: '#0066FF', glow: '#0066FF40' },
  { icon: '📁', label: 'Projects',     path: '/erp/projects',     color: '#00D9FF', glow: '#00D9FF40' },
  { icon: '💰', label: 'Finance',      path: '/erp/finance',      color: '#18C77A', glow: '#18C77A40' },
  { icon: '🧾', label: 'Invoices',     path: '/erp/invoices',     color: '#8B5CF6', glow: '#8B5CF640' },
  { icon: '📋', label: 'Quotations',   path: '/erp/quotations',   color: '#F05A67', glow: '#F05A6740' },
  { icon: '👤', label: 'Staff',        path: '/erp/staff',        color: '#00D9FF', glow: '#00D9FF40' },
  { icon: '📊', label: 'Analytics',    path: '/erp/analytics',    color: '#18C77A', glow: '#18C77A40' },
  { icon: '📝', label: 'Requirements', path: '/erp/requirements', color: '#F5B942', glow: '#F5B94240' },
  { icon: '📄', label: 'Templates',    path: '/erp/templates',    color: '#8B5CF6', glow: '#8B5CF640' },
  { icon: '💬', label: 'Messages',     path: '/erp/messages',     color: '#0066FF', glow: '#0066FF40' },
  { icon: '⚙️', label: 'Settings',    path: '/erp/settings',     color: '#91A0BC', glow: '#91A0BC30' },
];

export default function ERPDashboard() {
  const navigate = useNavigate();
  const { isDevSession } = useAuth();
  const live = isFirebaseConfigured && !isDevSession;
  const [stats, setStats] = useState(EMPTY_STATS);
  const [projects, setProjects] = useState([]);
  const [leads, setLeads] = useState([]);
  const [quotesCount, setQuotesCount] = useState(0);
  const [staff, setStaff] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [activity, setActivity] = useState([]);
  const [returnedSheets, setReturnedSheets] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [tickerIdx, setTickerIdx] = useState(0);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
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
      setQuotesCount(s.size);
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

  const today = new Date().toLocaleDateString('en-US', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';

  const activeProjects = projects
    .filter(p => p.status !== 'Completed' && p.status !== 'archived')
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
    .slice(0, 5);
  const visibleStaff = staff.slice(0, 5);

  // Live Updates ticker items
  const tickerItems = useMemo(() => {
    const items = [];
    if (stats.leads > 0) items.push({ badge: 'New', badgeColor: '#18C77A', text: `${stats.leads} new client lead(s) awaiting review`, path: '/erp/leads' });
    if (returnedSheets > 0) items.push({ badge: 'Review', badgeColor: '#00D9FF', text: `${returnedSheets} staff work sheet(s) returned for approval`, path: '/erp/staff?tab=updates' });
    if (activeProjects.length > 0) items.push({ badge: 'Active', badgeColor: '#8B5CF6', text: `${activeProjects[0].title} — ${activeProjects[0].completion || 0}% progress`, path: '/erp/projects' });
    items.push({ badge: 'Live', badgeColor: '#0066FF', text: `SMART ERP v2.0 — All modules synced with real-time Firestore`, path: '/erp/analytics' });
    return items;
  }, [stats.leads, returnedSheets, activeProjects]);

  const currentTicker = tickerItems[tickerIdx % Math.max(1, tickerItems.length)] || tickerItems[0];

  // Donut chart segments from real projects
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

  // Gradient bar chart metrics from real Firestore totals
  const barMetrics = useMemo(() => {
    const raw = [
      { label: 'Clients', value: stats.clients, from: '#0066FF', to: '#00D9FF' },
      { label: 'Projects', value: projects.length, from: '#8B5CF6', to: '#6366F1' },
      { label: 'Quotes', value: quotesCount, from: '#18C77A', to: '#10B981' },
      { label: 'Staff', value: staff.length, from: '#F5B942', to: '#F97316' },
      { label: 'Tasks', value: assignments.length, from: '#EC4899', to: '#F05A67' },
    ];
    const maxVal = Math.max(1, ...raw.map(r => r.value));
    return raw.map(r => ({ ...r, heightPct: Math.max(12, Math.round((r.value / maxVal) * 100)) }));
  }, [stats.clients, projects.length, quotesCount, staff.length, assignments.length]);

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

  // Build SVG Donut arcs
  const donutRadius = 46;
  const donutCircumference = 2 * Math.PI * donutRadius;
  let donutOffset = 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

      {/* ── Row 1: Latest Updates Ticker Bar (matching reference) ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        background: 'linear-gradient(90deg, rgba(16,32,74,0.88) 0%, rgba(8,19,46,0.92) 100%)',
        border: `1px solid ${C.border}`, borderRadius: 14, padding: '8px 12px',
        boxShadow: '0 6px 20px rgba(2,8,23,0.35)',
      }}>
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 6,
          padding: '5px 12px', borderRadius: 10, flexShrink: 0,
          background: 'linear-gradient(135deg, #6366F1, #8B5CF6)',
          color: '#fff', fontSize: 11.5, fontWeight: 800,
          boxShadow: '0 4px 14px rgba(139,92,246,0.38)',
        }}>
          <Zap size={13} /> Live Updates
        </div>
        <div
          onClick={() => currentTicker?.path && navigate(currentTicker.path)}
          style={{ flex: 1, minWidth: 180, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
          <span style={{ fontSize: 12, color: C.subtle, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {currentTicker?.text}
          </span>
          {currentTicker?.badge && (
            <span style={{
              fontSize: 9.5, fontWeight: 800, padding: '2px 8px', borderRadius: 99,
              background: `${currentTicker.badgeColor}22`, color: currentTicker.badgeColor,
              border: `1px solid ${currentTicker.badgeColor}45`, flexShrink: 0,
            }}>{currentTicker.badge}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" onClick={() => setTickerIdx(i => (i - 1 + tickerItems.length) % tickerItems.length)}
            aria-label="Previous update"
            style={{ width: 26, height: 26, borderRadius: 8, background: 'rgba(255,255,255,0.05)', border: `1px solid ${C.border}`, color: C.subtle, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <ChevronLeft size={14} />
          </button>
          <button type="button" onClick={() => setTickerIdx(i => (i + 1) % tickerItems.length)}
            aria-label="Next update"
            style={{ width: 26, height: 26, borderRadius: 8, background: 'rgba(255,255,255,0.05)', border: `1px solid ${C.border}`, color: C.subtle, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <ChevronRight size={14} />
          </button>
        </div>
      </div>

      {/* ── Row 2: Executive Hero Banner + Date/Greeting Card ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '2.1fr 1fr', gap: 16 }}>
        <div style={{
          background: 'linear-gradient(120deg, rgba(0,102,255,0.34) 0%, rgba(14,42,102,0.88) 48%, rgba(0,217,255,0.22) 100%)',
          border: '1px solid rgba(56,163,255,0.38)',
          borderRadius: 18, padding: isMobile ? '18px 16px' : '22px 26px',
          position: 'relative', overflow: 'hidden',
          boxShadow: '0 14px 36px rgba(0,60,180,0.25), inset 0 1px 0 rgba(255,255,255,0.12)',
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14,
        }}>
          <div style={{ position: 'absolute', right: -40, top: -40, width: 220, height: 220, borderRadius: '50%', background: 'radial-gradient(circle, rgba(0,217,255,0.28), transparent 70%)', pointerEvents: 'none' }} />
          <div style={{ position: 'relative' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 99, background: 'rgba(0,217,255,0.14)', border: '1px solid rgba(0,217,255,0.35)', fontSize: 10, fontWeight: 800, color: '#00D9FF', letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: 8 }}>
              <Sparkles size={11} /> Enterprise Resource Planning
            </div>
            <div style={{ fontSize: isMobile ? 22 : 26, fontWeight: 900, color: '#ffffff', letterSpacing: '-0.4px' }}>
              SMART Pvt Ltd — Operations Hub
            </div>
            <div style={{ fontSize: 12.5, color: '#C4D6ED', marginTop: 4 }}>
              Speed &nbsp;|&nbsp; Security &nbsp;|&nbsp; Scalability &nbsp;·&nbsp; <strong style={{ color: '#18C77A' }}>{stats.leads} pending leads</strong> ready for review
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', position: 'relative' }}>
            <ERPBtn onClick={() => navigate('/erp/leads')} variant="primary">🔔 View Leads ({stats.leads})</ERPBtn>
            <ERPBtn onClick={() => navigate('/erp/clients')} variant="secondary">+ New Client</ERPBtn>
            <ERPBtn onClick={() => navigate('/erp/finance')} variant="secondary">💰 Finance Tracker</ERPBtn>
          </div>
        </div>

        {/* Right Date & Greeting Card */}
        <div style={{
          background: 'linear-gradient(155deg, rgba(13,30,68,0.92) 0%, rgba(7,16,40,0.96) 100%)',
          border: `1px solid ${C.border}`, borderRadius: 18, padding: '18px 20px',
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12,
          boxShadow: '0 10px 28px rgba(2,8,23,0.4), inset 0 1px 0 rgba(255,255,255,0.06)',
        }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 11.5, fontWeight: 600, color: C.subtle, background: 'rgba(255,255,255,0.05)', padding: '6px 10px', borderRadius: 10, border: `1px solid ${C.border}`, alignSelf: 'flex-start' }}>
            <Calendar size={13} style={{ color: C.cyan }} /> {today}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: C.muted, fontWeight: 600 }}>{greet},</div>
              <div style={{ fontSize: 20, fontWeight: 900, color: '#fff', marginTop: 2 }}>SMART Admin</div>
              <div style={{ fontSize: 11, color: C.cyan, fontWeight: 700, marginTop: 3 }}>Super Admin · SMART Pvt Ltd</div>
            </div>
            <div style={{
              width: 52, height: 52, borderRadius: 16, flexShrink: 0,
              background: 'linear-gradient(135deg, rgba(0,102,255,0.28), rgba(0,217,255,0.2))',
              border: '1px solid rgba(0,217,255,0.4)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 22, fontWeight: 900, color: '#fff',
              boxShadow: '0 8px 20px rgba(0,102,255,0.3)',
            }}>S</div>
          </div>
        </div>
      </div>

      {/* ── Login notifications ── */}
      <NotificationAlert
        heading="Action items awaiting your review"
        sub="Tap a card to jump straight to it."
        items={adminAlerts}
      />

      {loadError && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 14px', borderRadius: 10,
          background: 'rgba(240,90,103,0.1)', border: '1px solid rgba(240,90,103,0.35)',
          fontSize: 11, color: C.red, lineHeight: 1.5,
        }}>⚠️ {loadError}</div>
      )}

      {/* ── Mobile Quick Apps Grid ── */}
      {isMobile && (
        <div style={{
          background: 'rgba(6,17,43,0.75)', border: `1px solid ${C.border}`,
          borderRadius: 16, padding: '14px 12px',
        }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.8px', marginBottom: 12, paddingLeft: 2 }}>
            Quick Apps
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
            {APP_MODULES.map((m) => (
              <button key={m.path} onClick={() => navigate(m.path)} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, background: 'none', border: 'none', padding: '6px 2px', cursor: 'pointer' }}>
                <div style={{
                  width: 48, height: 48, borderRadius: 15,
                  background: `linear-gradient(135deg, ${m.color}28, ${m.color}10)`,
                  border: `1px solid ${m.color}45`, boxShadow: `0 4px 14px ${m.glow}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 21, position: 'relative',
                }}>
                  {m.icon}
                  {m.path === '/erp/leads' && stats.leads > 0 && (
                    <span style={{ position: 'absolute', top: -4, right: -4, minWidth: 16, height: 16, borderRadius: 99, background: '#F05A67', color: '#fff', fontSize: 9, fontWeight: 800, padding: '0 4px', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid #040D1F' }}>
                      {stats.leads > 9 ? '9+' : stats.leads}
                    </span>
                  )}
                </div>
                <span style={{ fontSize: 10, fontWeight: 600, color: C.subtle, textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                  {m.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Row 3: 4 Glowing Sparkline KPI Cards ── */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, minmax(0, 1fr))',
        gap: isMobile ? 10 : 14,
      }}>
        <ERPStatCard icon={Users} value={stats.clients} label="Active Clients" color="#0066FF" change="Live directory" onClick={() => navigate('/erp/clients')} />
        <ERPStatCard icon={FolderKanban} value={stats.projects} label="Active Projects" color="#18C77A" change={`${projects.length} total`} onClick={() => navigate('/erp/projects')} />
        <ERPStatCard icon={Bell} value={stats.leads} label="Pending Leads" color="#8B5CF6" change="Awaiting review" onClick={() => navigate('/erp/leads')} />
        <ERPStatCard icon={Wallet} value={stats.revenue} label="Total Revenue" color="#F5B942" change="Received payments" onClick={() => navigate('/erp/finance')} />
      </div>

      {/* ── Row 4: Executive Analytics + Recent Activity ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '2.1fr 1fr', gap: 16 }}>
        {/* Left: 2 Visual Charts */}
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 16 }}>
          {/* Donut Chart: Project Status Overview */}
          <ERPPanel>
            <ERPPanelHeader title="Project Status Overview" icon={PieChart} action={<span onClick={() => navigate('/erp/projects')}>View →</span>} />
            <div style={{ padding: '18px 16px', display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', justifyContent: 'center' }}>
              <div style={{ position: 'relative', width: 124, height: 124, flexShrink: 0 }}>
                <svg width="124" height="124" viewBox="0 0 124 124">
                  <circle cx="62" cy="62" r={donutRadius} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="14" />
                  {projectSegments.items.map(seg => {
                    if (!seg.count || !projectSegments.total) return null;
                    const len = (seg.count / projectSegments.total) * donutCircumference;
                    const el = (
                      <circle key={seg.key} cx="62" cy="62" r={donutRadius} fill="none"
                        stroke={seg.color} strokeWidth="14"
                        strokeDasharray={`${len} ${donutCircumference - len}`}
                        strokeDashoffset={-donutOffset}
                        transform="rotate(-90 62 62)"
                      />
                    );
                    donutOffset += len;
                    return el;
                  })}
                </svg>
                <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                  <div style={{ fontSize: 10, color: C.muted, fontWeight: 600 }}>Projects</div>
                  <div style={{ fontSize: 22, fontWeight: 900, color: '#fff', lineHeight: 1.1 }}>{projectSegments.total}</div>
                </div>
              </div>
              <div style={{ flex: 1, minWidth: 140, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {projectSegments.items.map(seg => (
                  <div key={seg.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: C.subtle }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: seg.color }} />
                      {seg.key}
                    </span>
                    <span style={{ fontWeight: 800, color: '#fff' }}>
                      {seg.count} <span style={{ color: C.muted, fontWeight: 600, fontSize: 10 }}>({seg.pct}%)</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </ERPPanel>

          {/* Gradient Bar Chart: Operations Distribution */}
          <ERPPanel>
            <ERPPanelHeader title="Operations Distribution" icon={BarChart3} action={<span onClick={() => navigate('/erp/analytics')}>Analytics →</span>} />
            <div style={{ padding: '20px 18px 16px' }}>
              <div style={{ height: 152, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-around', gap: 10, paddingTop: 18 }}>
                {barMetrics.map(b => (
                  <div key={b.label} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', justifyContent: 'flex-end', gap: 6 }}>
                    <span style={{ fontSize: 11, fontWeight: 800, color: '#fff' }}>{b.value}</span>
                    <div style={{
                      width: '100%', maxWidth: 34, height: `${b.heightPct}%`, minHeight: 14,
                      borderRadius: '8px 8px 4px 4px',
                      background: `linear-gradient(180deg, ${b.from} 0%, ${b.to} 100%)`,
                      boxShadow: `0 6px 18px ${b.from}44`,
                      transition: 'height 0.4s ease',
                    }} />
                    <span style={{ fontSize: 10.5, fontWeight: 600, color: C.muted }}>{b.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </ERPPanel>
        </div>

        {/* Right: Recent Activity Timeline */}
        <ERPPanel>
          <ERPPanelHeader title="Recent Activity" icon={TrendingUp} action={<span onClick={() => navigate('/erp/leads')}>View All →</span>} />
          {activity.length === 0 ? (
            <div style={{ padding: '28px', textAlign: 'center', color: C.muted, fontSize: 12 }}>
              Nothing yet — activity appears as leads and projects come in.
            </div>
          ) : (
            <div style={{ maxHeight: 245, overflowY: 'auto' }}>
              {activity.map((a, i) => (
                <div key={i} onClick={() => a.path && navigate(a.path)} style={{
                  padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'center',
                  borderTop: i > 0 ? `1px solid ${C.border}` : 'none', cursor: 'pointer',
                }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(0,102,255,0.06)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                  <div style={{
                    width: 30, height: 30, borderRadius: 10, flexShrink: 0,
                    background: `${a.color}22`, border: `1px solid ${a.color}45`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13,
                  }}>{a.icon}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</div>
                    <div style={{ fontSize: 10, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.sub}</div>
                  </div>
                  <span style={{ fontSize: 9.5, color: C.muted, flexShrink: 0 }}>{a.time}</span>
                </div>
              ))}
            </div>
          )}
        </ERPPanel>
      </div>

      {/* ── Row 5: Active Projects Table + Quick Actions 6-Tile Grid + Staff Overview ── */}
      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1.4fr 1fr 1fr', gap: 16 }}>
        {/* Active Projects */}
        <ERPPanel>
          <ERPPanelHeader title="Active Projects" icon={FolderKanban} action={<span onClick={() => navigate('/erp/projects')}>View All →</span>} />
          {activeProjects.length === 0 ? (
            <div style={{ padding: '28px', textAlign: 'center', color: C.muted, fontSize: 12 }}>No active projects yet.</div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <tbody>
                  {activeProjects.map((proj) => {
                    const projAs = assignments.filter(a => a.projectId === proj.id);
                    return (
                      <tr key={proj.id} onClick={() => navigate('/erp/projects')} style={{ cursor: 'pointer' }}
                        onMouseEnter={e => e.currentTarget.style.background = 'rgba(0,102,255,0.06)'}
                        onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                        <td style={{ padding: '10px 14px', borderTop: `1px solid ${C.border}` }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                            <ERPAvatar name={proj.clientName} color="#0066FF" size={28} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 12, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 150 }}>{proj.title}</div>
                              <div style={{ fontSize: 10, color: C.muted }}>{proj.clientName || 'Client'} · {projAs.length} staff</div>
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '10px 14px', borderTop: `1px solid ${C.border}`, minWidth: 90 }}>
                          <div style={{ fontSize: 10, color: C.cyan, marginBottom: 4, fontWeight: 700 }}>{proj.completion || 0}%</div>
                          <ERPProgress value={proj.completion || 0} />
                        </td>
                        <td style={{ padding: '10px 14px', borderTop: `1px solid ${C.border}`, textAlign: 'right' }}>
                          <ERPBadge status={proj.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </ERPPanel>

        {/* Quick Actions 6-Tile Grid (matching reference) */}
        <ERPPanel>
          <ERPPanelHeader title="Quick Actions" icon={Zap} />
          <div style={{ padding: 14, display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
            {[
              { label: 'Add Client', icon: Plus, color: '#0066FF', path: '/erp/clients' },
              { label: 'New Quotation', icon: Receipt, color: '#18C77A', path: '/erp/quotations' },
              { label: 'Invoices', icon: FileText, color: '#8B5CF6', path: '/erp/invoices' },
              { label: 'Finance', icon: Wallet, color: '#F5B942', path: '/erp/finance' },
              { label: 'Manage Staff', icon: UserCheck, color: '#00D9FF', path: '/erp/staff' },
              { label: 'Analytics', icon: BarChart3, color: '#EC4899', path: '/erp/analytics' },
            ].map(act => (
              <button key={act.label} type="button" onClick={() => navigate(act.path)} style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                gap: 8, padding: '14px 10px', borderRadius: 14, cursor: 'pointer',
                background: 'rgba(13,30,68,0.68)', border: `1px solid ${C.border}`,
                color: C.text, fontSize: 11.5, fontWeight: 700, transition: 'all 0.16s ease',
              }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = `${act.color}88`; e.currentTarget.style.background = `${act.color}18`; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.background = 'rgba(13,30,68,0.68)'; }}>
                <div style={{
                  width: 34, height: 34, borderRadius: 10,
                  background: `${act.color}24`, border: `1px solid ${act.color}55`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  boxShadow: `0 4px 12px ${act.color}30`,
                }}>
                  <act.icon size={16} style={{ color: act.color }} />
                </div>
                <span>{act.label}</span>
              </button>
            ))}
          </div>
        </ERPPanel>

        {/* Staff Overview */}
        <ERPPanel>
          <ERPPanelHeader title="Team Overview" icon={UserCheck} action={<span onClick={() => navigate('/erp/staff')}>Manage →</span>} />
          <div style={{ padding: '4px 0' }}>
            {visibleStaff.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', color: C.muted, fontSize: 12 }}>
                No staff yet — add your team in Staff Management.
              </div>
            ) : visibleStaff.map((s, i) => {
              const open = assignments.filter(a => a.staffId === s.id && a.status !== 'Completed').length;
              return (
                <div key={s.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
                  borderTop: i > 0 ? `1px solid ${C.border}` : 'none', cursor: 'pointer',
                }}
                  onMouseEnter={e => e.currentTarget.style.background = 'rgba(0,102,255,0.05)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  onClick={() => navigate('/erp/staff')}>
                  <div style={{
                    width: 32, height: 32, borderRadius: 10,
                    background: `linear-gradient(135deg, ${chipColor(s.name)}, ${chipColor(s.name)}99)`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: '#fff', fontWeight: 800, fontSize: 12, flexShrink: 0,
                  }}>{initialsOf(s.name)}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                    <div style={{ fontSize: 10, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.role || s.department || '—'}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                    <ERPBadge status={s.status} size="sm" />
                    <span style={{ fontSize: 10, color: C.muted }}>{open}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </ERPPanel>
      </div>
    </div>
  );
}
