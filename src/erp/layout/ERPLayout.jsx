import React, { useState, useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { collection, query, where, orderBy, limit, onSnapshot } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import ERPSidebar from './ERPSidebar';
import ERPTopbar from './ERPTopbar';
import MobileFinanceTracker from '../components/MobileFinanceTracker';
import { accentForPath } from '../config/moduleAccents';
import {
  LayoutDashboard, Bell, Users, FolderKanban,
  UserCheck, BarChart3, Settings, MessageCircle,
  Receipt, FileText, Menu
} from 'lucide-react';

// Mobile bottom nav items (5 max for thumb reach)
const MOBILE_NAV = [
  { path: '/erp',           label: 'Home',      icon: LayoutDashboard, exact: true },
  { path: '/erp/leads',     label: 'Leads',     icon: Bell,            badge: 'leads' },
  { path: '/erp/projects',  label: 'Projects',  icon: FolderKanban },
  { path: '/erp/staff',     label: 'Staff',     icon: UserCheck },
  { path: '/erp/analytics', label: 'Reports',   icon: BarChart3 },
];

// Page title map
const PAGE_META = {
  '/erp':                 { title: 'Dashboard',           subtitle: 'Overview of your business operations' },
  '/erp/leads':           { title: 'Leads',               subtitle: 'Client requests & quote submissions' },
  '/erp/clients':         { title: 'Clients',             subtitle: 'Manage all client accounts & portal access' },
  '/erp/projects':        { title: 'Projects',            subtitle: 'Track all active & completed projects' },
  '/erp/requirements':    { title: 'Requirement Forms',   subtitle: 'Build & send requirement forms to clients' },
  '/erp/quotations':      { title: 'Quotations',          subtitle: 'Create, e-sign & manage client quotations' },
  '/erp/templates':       { title: 'Templates',           subtitle: 'Reusable quotation & document templates' },
  '/erp/invoices':        { title: 'Invoices & Receipts', subtitle: 'Billing, payment proofs & saved receipts' },
  '/erp/finance':         { title: 'Income & Expenses',   subtitle: 'Live cash flow, monthly & annual reports' },
  '/erp/staff':           { title: 'HR & Staff',          subtitle: 'Team directory, tasks, attendance & payroll' },
  '/erp/offer-letters':   { title: 'Offer Letters',       subtitle: 'Generate & manage staff offer letters' },
  '/erp/nda':             { title: 'NDA Agreements',      subtitle: 'Non-disclosure & legal agreements' },
  '/erp/whatsapp-alerts': { title: 'WhatsApp Alerts',     subtitle: 'Automated team & client notifications' },
  '/erp/access-rules':    { title: 'Access Rules',        subtitle: 'Portal permissions & Firestore security' },
  '/erp/messages':        { title: 'Messages',            subtitle: 'Client & staff conversations' },
  '/erp/services':        { title: 'Services Catalog',    subtitle: 'Manage website services & archive' },
  '/erp/qr-services':     { title: 'QR Services',         subtitle: 'Client request & service QR codes' },
  '/erp/analytics':       { title: 'Analytics',           subtitle: 'Business performance insights' },
  '/erp/achievements':    { title: 'Achievements',        subtitle: 'Milestones & company showcase' },
  '/erp/settings':        { title: 'Settings',            subtitle: 'System & account configuration' },
};

// Dev mock notifications
const DEV_NOTIFICATIONS = [
  { icon: '🔔', text: 'New client request from Rahul M. — ERP System', time: '2 min ago', read: false, link: '/erp/leads' },
  { icon: '✅', text: 'John P. accepted quotation #QT-024', time: '18 min ago', read: false, link: '/erp/quotations' },
  { icon: '💰', text: 'Advance payment confirmed — Sarah F.', time: '1 hr ago', read: true, link: '/erp/invoices' },
  { icon: '📝', text: 'Requirement form filled by Kumar A.', time: '2 hr ago', read: true, link: '/erp/requirements' },
];

// "2 min ago" style stamp for live lead notifications
const relTime = (ts) => {
  if (!ts?.toDate) return 'just now';
  const mins = Math.floor((Date.now() - ts.toDate().getTime()) / 60000);
  if (mins < 1)  return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24)  return `${hrs} hr ago`;
  return `${Math.floor(hrs / 24)} d ago`;
};

export default function ERPLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isDevSession } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [leadCount, setLeadCount]   = useState(0);
  const [msgCount,  setMsgCount]    = useState(0);
  const [notifications, setNotifications] = useState(DEV_NOTIFICATIONS);
  // Live website/QR request notifications (bell dropdown)
  const [liveNotifs, setLiveNotifs] = useState([]);
  const [leaveNotifs, setLeaveNotifs] = useState([]);
  const [readIds,    setReadIds]    = useState([]);
  const seededNotifs  = useRef(false);
  const seededLeaves  = useRef(false);
  const contentRef    = useRef(null);
  const meshBgRef     = useRef(null);
  const cursorGlowRef = useRef(null);

  const meta = PAGE_META[location.pathname] || { title: 'ERP', subtitle: '' };
  const currentAccent = accentForPath(location.pathname);

  // Subtle background-only mouse/trackpad parallax + ambient glow (content stays 100% still).
  useEffect(() => {
    if (isMobile) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let rafId = 0;
    let targetX = 0.5;
    let targetY = 0.45;
    let curX = 0.5;
    let curY = 0.45;

    const tick = () => {
      curX += (targetX - curX) * 0.08;
      curY += (targetY - curY) * 0.08;
      const dx = (curX - 0.5) * -26;
      const dy = (curY - 0.5) * -18;
      if (meshBgRef.current) {
        meshBgRef.current.style.transform = `scale(1.06) translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
      }
      if (cursorGlowRef.current) {
        cursorGlowRef.current.style.setProperty('--mx', `${(curX * 100).toFixed(2)}%`);
        cursorGlowRef.current.style.setProperty('--my', `${(curY * 100).toFixed(2)}%`);
      }
      if (Math.abs(targetX - curX) > 0.0005 || Math.abs(targetY - curY) > 0.0005) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const onMove = (e) => {
      targetX = Math.max(0, Math.min(1, e.clientX / Math.max(1, window.innerWidth)));
      targetY = Math.max(0, Math.min(1, e.clientY / Math.max(1, window.innerHeight)));
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isMobile]);

  // Button ripple across every admin page (delegated from the content area).
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const onDown = (e) => {
      const btn = e.target.closest('button, .erp-btn, .erp-hover');
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height);
      const ink = document.createElement('span');
      ink.className = 'sp-ripple-ink';
      ink.style.width = ink.style.height = `${size}px`;
      ink.style.left = `${e.clientX - rect.left - size / 2}px`;
      ink.style.top  = `${e.clientY - rect.top  - size / 2}px`;
      if (!/sp-ripple/.test(btn.className)) btn.classList.add('sp-ripple');
      btn.appendChild(ink);
      setTimeout(() => ink.remove(), 600);
    };
    el.addEventListener('pointerdown', onDown);
    return () => el.removeEventListener('pointerdown', onDown);
  }, [location.pathname]);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => { setMobileOpen(false); }, [location.pathname]);

  // Live lead count from Firestore
  useEffect(() => {
    if (!isFirebaseConfigured || isDevSession) {
      setLeadCount(3); // dev mock
      return;
    }
    const q = query(collection(db, 'leads'), where('status', '==', 'New'));
    return onSnapshot(q, snap => setLeadCount(snap.size));
  }, [isDevSession]);

  // Live unread message count from Firestore conversations
  useEffect(() => {
    if (!isFirebaseConfigured || isDevSession) {
      setMsgCount(2); // dev mock: 2 unread conversations
      return;
    }
    const q = query(collection(db, 'conversations'));
    return onSnapshot(q, (snap) => {
      let count = 0;
      snap.docs.forEach(d => {
        const data = d.data();
        if ((data.unreadForAdmin || 0) > 0) count++;
      });
      setMsgCount(count);
    }, () => setMsgCount(0));
  }, [isDevSession]);

  // ── Live admin notifications ─────────────────────────────────────
  // Every website request form submission (including QR-scan requests)
  // lands in `leads`. Mirror the newest ones into the topbar bell so the
  // admin is pinged the moment a customer submits. Leads that already
  // existed when the admin opened ERP start as read — only NEW arrivals
  // show the unread dot.
  useEffect(() => {
    if (!isFirebaseConfigured || isDevSession) return;
    const q = query(collection(db, 'leads'), orderBy('createdAt', 'desc'), limit(8));
    return onSnapshot(q, snap => {
      const items = snap.docs.map(d => {
        const L = d.data();
        const viaQR = String(L.page || '').includes('/services/qr/');
        return {
          id:   d.id,
          icon: viaQR ? '📱' : '🌐',
          text: `New request: ${L.name || 'Guest'} — ${L.service || 'Service'}${L.company ? ` (${L.company})` : ''} · ${L.phone || L.email || ''}${viaQR ? ' · via QR scan' : ''}`,
          time: relTime(L.createdAt),
          link: '/erp/leads',
        };
      });
      setLiveNotifs(items);
      if (!seededNotifs.current) {
        seededNotifs.current = true;
        setReadIds(items.map(i => i.id));
      }
    });
  }, [isDevSession]);

  // ── Leave applications filed by staff ────────────────────────────
  // A staff member's leave letter lands in `leaves` as Pending; the newest
  // ones sit at the top of the bell so the admin is pinged the moment one
  // arrives and jumps straight to Staff → Attendance → Leave Requests.
  // Already-pending requests when ERP first opens start as read, so only NEW
  // submissions show the unread dot (same rule as the leads bell).
  useEffect(() => {
    if (!isFirebaseConfigured || isDevSession) return;
    const q = query(collection(db, 'leaves'), orderBy('createdAt', 'desc'), limit(8));
    return onSnapshot(q, snap => {
      const items = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(L => (L.status || 'Pending') === 'Pending')
        .map(L => ({
          id:   `leave-${L.id}`,
          icon: '🏖',
          text: `Leave application: ${L.staffName || 'Staff'} — ${L.days || 1} day${L.days === 1 ? '' : 's'} ${L.type || 'leave'} (${String(L.from || '').slice(0, 10)} → ${String(L.to || '').slice(0, 10)})`,
          time: relTime(L.createdAt),
          link: '/erp/staff?tab=attendance',
        }));
      setLeaveNotifs(items);
      if (!seededLeaves.current) {
        seededLeaves.current = true;
        setReadIds(prev => Array.from(new Set([...prev, ...items.map(i => i.id)])));
      }
    }, () => setLeaveNotifs([]));
  }, [isDevSession]);

  const useLiveNotifs = isFirebaseConfigured && !isDevSession;
  const bellNotifications = useLiveNotifs
    ? [...leaveNotifs, ...liveNotifs].map(n => ({ ...n, read: readIds.includes(n.id) }))
    : DEV_NOTIFICATIONS;
  const markAllNotifsRead = () => setReadIds(Array.from(new Set([...liveNotifs, ...leaveNotifs].map(n => n.id))));

  // Bell click → mark that one read + jump to the page it points to
  const openNotif = (n) => {
    if (n?.id) setReadIds(prev => (prev.includes(n.id) ? prev : [...prev, n.id]));
    if (n?.link) navigate(n.link);
  };

  const toggleSidebar = () => {
    if (isMobile) setMobileOpen(o => !o);
    else setCollapsed(c => !c);
  };

  const sidebarWidth = isMobile ? 0 : (collapsed ? 64 : 224);

  return (
    <div style={{
      display: 'flex',
      height: '100vh',
      overflow: 'hidden',
      background: '#040D1F',
      position: 'relative',
    }}>
      {/* ── Background effects ── */}
      <div style={{
        position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none',
        background: `
          radial-gradient(ellipse 80% 50% at 50% -20%, rgba(0,102,255,0.18), transparent),
          radial-gradient(ellipse 50% 40% at 85% 85%, rgba(0,217,255,0.06), transparent),
          linear-gradient(180deg, #040D1F 0%, #060F20 100%)
        `,
      }} />
      {/* Animated neural-mesh background with smooth mouse/trackpad parallax */}
      <div
        ref={meshBgRef}
        style={{
          position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none',
          backgroundImage: 'url(/images/erp-mesh-bg.png)',
          backgroundSize: 'cover',
          backgroundPosition: 'center center',
          opacity: 0.44,
          mixBlendMode: 'screen',
          transform: 'scale(1.06) translate3d(0, 0, 0)',
          willChange: 'transform',
          animation: 'erpMeshPulse 14s ease-in-out infinite',
        }}
      />
      {/* Soft cursor-tracking ambient light */}
      <div
        ref={cursorGlowRef}
        style={{
          position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none',
          background: 'radial-gradient(560px circle at var(--mx, 50%) var(--my, 45%), rgba(0,163,255,0.15), rgba(0,102,255,0.05) 42%, transparent 72%)',
        }}
      />
      <div style={{
        position: 'fixed', inset: 0, zIndex: 0, pointerEvents: 'none',
        backgroundImage: `
          linear-gradient(rgba(32,52,93,0.22) 1px, transparent 1px),
          linear-gradient(90deg, rgba(32,52,93,0.22) 1px, transparent 1px)
        `,
        backgroundSize: '40px 40px',
        maskImage: 'radial-gradient(ellipse 100% 100% at 50% 0%, black 30%, transparent 75%)',
        WebkitMaskImage: 'radial-gradient(ellipse 100% 100% at 50% 0%, black 30%, transparent 75%)',
      }} />
      {/* Glow orbs */}
      <div style={{ position:'fixed', width:500, height:500, borderRadius:'50%', background:'rgba(0,102,255,0.06)', filter:'blur(100px)', top:-150, right:-100, pointerEvents:'none', zIndex:0 }} />
      <div style={{ position:'fixed', width:350, height:350, borderRadius:'50%', background:'rgba(0,217,255,0.04)', filter:'blur(80px)', bottom:50, left:50, pointerEvents:'none', zIndex:0 }} />

      <style>{`
        @keyframes erpMeshPulse {
          0%, 100% { opacity: 0.38; filter: brightness(0.95); }
          50% { opacity: 0.52; filter: brightness(1.12); }
        }
        .erp-mobile-only { display: none !important; }
        .erp-desktop-only { display: block; }
        @media (max-width: 767px) {
          .erp-mobile-only { display: block !important; }
          .erp-mobile-flex { display: flex !important; }
          .erp-desktop-only { display: none !important; }
          .erp-mobile-cards { display: flex; flex-direction: column; gap: 10px; padding: 12px; }
          .erp-mcard {
            background: rgba(10, 24, 56, 0.72);
            border: 1px solid rgba(32, 52, 93, 0.65);
            border-radius: 14px;
            padding: 12px 13px;
            display: flex;
            flex-direction: column;
            gap: 8px;
          }
          .erp-mcard-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
          }
          .erp-mcard-meta {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 6px 10px;
            font-size: 11px;
          }
        }
      `}</style>

      {/* Mobile overlay */}
      {isMobile && mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 40 }}
        />
      )}

      {/* ── Sidebar (desktop rail + mobile drawer) ── */}
      <div style={{
        position: isMobile ? 'fixed' : 'relative',
        zIndex: 50,
        flexShrink: 0,
        height: '100%',
        width: isMobile ? 224 : sidebarWidth,
        transform: isMobile && !mobileOpen ? 'translateX(-105%)' : 'none',
        transition: 'transform 0.25s ease, width 0.3s',
        boxShadow: isMobile && mobileOpen ? '8px 0 32px rgba(0,0,0,0.45)' : 'none',
      }}>
        <ERPSidebar
          collapsed={!isMobile && collapsed}
          onToggle={toggleSidebar}
          badges={{ leads: leadCount, messages: msgCount }}
        />
      </div>

      {/* ── Main area ── */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
        <ERPTopbar
          title={meta.title}
          subtitle={meta.subtitle}
          accent={currentAccent}
          onToggleSidebar={toggleSidebar}
          sidebarCollapsed={isMobile ? !mobileOpen : collapsed}
          notifications={bellNotifications}
          onMarkAllRead={markAllNotifsRead}
          onNotifClick={openNotif}
        />

        {/* Page content */}
        <main ref={contentRef} style={{
          flex: 1,
          overflowY: 'auto',
          padding: isMobile ? '14px 10px' : 24,
          paddingBottom: isMobile ? 140 : 24, // space for bottom nav + floating tracker
          scrollbarWidth: 'thin',
          scrollbarColor: 'rgba(32,52,93,0.8) transparent',
        }}>
          <div key={location.pathname} className="sp-rise">
            <Outlet />
          </div>
        </main>
      </div>

      {/* ── Mobile Bottom Navigation Bar ── */}
      {isMobile && (
        <nav style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 60,
          display: 'flex',
          alignItems: 'stretch',
          height: 62,
          background: 'rgba(4,13,31,0.97)',
          backdropFilter: 'blur(20px)',
          borderTop: '1px solid rgba(32,52,93,0.6)',
          boxShadow: '0 -4px 24px rgba(0,0,0,0.5)',
        }}>
          {MOBILE_NAV.map(({ path, label, icon: Icon, exact, badge }) => {
            const isActive = exact
              ? location.pathname === path
              : location.pathname.startsWith(path) && path !== '/erp'
                ? true
                : path === '/erp' && location.pathname === '/erp';
            const count = badge === 'leads' ? leadCount : badge === 'messages' ? msgCount : 0;
            const accent = accentForPath(path);
            return (
              <button
                key={path}
                onClick={() => navigate(path)}
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '6px 2px',
                  position: 'relative',
                  color: isActive ? '#fff' : '#91A0BC',
                  transition: 'color 0.15s',
                }}
              >
                {/* Active indicator bar at top */}
                {isActive && (
                  <div style={{
                    position: 'absolute',
                    top: 0,
                    left: '20%',
                    right: '20%',
                    height: 2,
                    borderRadius: '0 0 2px 2px',
                    background: `linear-gradient(90deg, ${accent.from}, ${accent.to})`,
                    boxShadow: `0 0 8px ${accent.to}99`,
                  }} />
                )}
                {/* Icon with glow when active */}
                <div style={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 32,
                  height: 32,
                  borderRadius: 10,
                  background: isActive
                    ? `linear-gradient(135deg, ${accent.from}33, ${accent.to}22)`
                    : 'transparent',
                  transition: 'background 0.2s',
                }}>
                  <Icon size={18} style={{
                    color: isActive ? accent.to : '#91A0BC',
                    filter: isActive ? `drop-shadow(0 0 6px ${accent.to}99)` : 'none',
                    transition: 'all 0.15s',
                  }} />
                  {count > 0 && (
                    <span style={{
                      position: 'absolute',
                      top: -2,
                      right: -2,
                      width: 14,
                      height: 14,
                      borderRadius: '50%',
                      background: 'linear-gradient(135deg, #F05A67, #FF8C69)',
                      color: '#fff',
                      fontSize: 8,
                      fontWeight: 800,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      border: '1.5px solid #040D1F',
                    }}>{count > 9 ? '9+' : count}</span>
                  )}
                </div>
                <span style={{
                  fontSize: 9,
                  fontWeight: isActive ? 700 : 500,
                  letterSpacing: '0.3px',
                  lineHeight: 1,
                }}>{label}</span>
              </button>
            );
          })}
          {/* "More" button → opens sidebar drawer */}
          <button
            onClick={toggleSidebar}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: '6px 2px',
              color: mobileOpen ? '#fff' : '#91A0BC',
            }}
          >
            <div style={{
              width: 32, height: 32, borderRadius: 10, display: 'flex',
              alignItems: 'center', justifyContent: 'center',
              background: mobileOpen ? 'rgba(0,102,255,0.2)' : 'transparent',
            }}>
              <Menu size={18} style={{ color: mobileOpen ? '#00D9FF' : '#91A0BC' }} />
            </div>
            <span style={{ fontSize: 9, fontWeight: mobileOpen ? 700 : 500, letterSpacing: '0.3px', lineHeight: 1 }}>More</span>
          </button>
        </nav>
      )}
      {isMobile && <MobileFinanceTracker />}
    </div>
  );
}
