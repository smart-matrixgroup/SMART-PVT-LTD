import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { company } from '../../config/company';
import {
  LayoutDashboard, Bell, Users, FolderKanban,
  ClipboardList, Receipt, FileText, UserCheck,
  MessageCircle, BarChart3, Trophy, Settings,
  LogOut, Briefcase, FileStack, QrCode, ShieldCheck,
  Wallet, ExternalLink, Globe, ChevronDown, Clock,
  ListChecks, FileSignature, Banknote, Megaphone, Lock
} from 'lucide-react';

const RAIL_BLUE = '#0066FF';

// Approved Phase 1 ERP Structure — preserves every existing route & tab
const NAV = [
  {
    section: 'Overview',
    collapsible: false,
    items: [
      { path: '/erp', label: 'Dashboard', icon: LayoutDashboard, exact: true },
    ],
  },
  {
    section: 'CRM & Clients',
    items: [
      { path: '/erp/leads',        label: 'Leads',        icon: Bell,          badge: 'leads' },
      { path: '/erp/clients',      label: 'Clients',      icon: Users },
      { path: '/erp/requirements', label: 'Requirements', icon: ClipboardList },
    ],
  },
  {
    section: 'Projects & Tasks',
    items: [
      { path: '/erp/projects',       label: 'Projects',    icon: FolderKanban },
      { path: '/erp/staff?tab=work', label: 'Assignments', icon: ListChecks },
    ],
  },
  {
    section: 'HR & Staff',
    items: [
      { path: '/erp/staff',                label: 'Staff Directory', icon: UserCheck },
      { path: '/erp/staff?tab=attendance', label: 'Attendance',      icon: Clock },
      { path: '/erp/staff?tab=updates',    label: 'Work Updates',    icon: ClipboardList },
      { path: '/erp/staff?tab=salary',     label: 'Payroll',         icon: Banknote },
      { path: '/erp/offer-letters',        label: 'Offer Letters',   icon: Briefcase },
    ],
  },
  {
    section: 'Finance',
    items: [
      { path: '/erp/finance',  label: 'Income & Expenses',  icon: Wallet },
      { path: '/erp/invoices', label: 'Invoices & Receipts', icon: FileText },
    ],
  },
  {
    section: 'Sales & Documents',
    items: [
      { path: '/erp/quotations', label: 'Quotations',     icon: Receipt },
      { path: '/erp/nda',        label: 'NDA Agreements', icon: FileSignature },
      { path: '/erp/templates',  label: 'Templates',      icon: FileStack },
    ],
  },
  {
    section: 'Services',
    items: [
      { path: '/erp/services',    label: 'Services Catalog', icon: Briefcase },
      { path: '/erp/qr-services', label: 'QR Services',      icon: QrCode },
    ],
  },
  {
    section: 'Communication',
    items: [
      { path: '/erp/messages',        label: 'Messages',        icon: MessageCircle, badge: 'messages' },
      { path: '/erp/whatsapp-alerts', label: 'WhatsApp Alerts', icon: Megaphone },
    ],
  },
  {
    section: 'Reports',
    items: [
      { path: '/erp/analytics', label: 'Analytics', icon: BarChart3 },
    ],
  },
  {
    section: 'Administration',
    items: [
      { path: '/erp/settings',     label: 'Settings',     icon: Settings },
      { path: '/erp/access-rules', label: 'Access Rules', icon: Lock },
      { path: '/erp/achievements', label: 'Achievements', icon: Trophy },
    ],
  },
];

// Unique collapsed rail icons (keep rail clean & scannable)
const RAIL_ITEMS = [
  { path: '/erp',              label: 'Dashboard',    icon: LayoutDashboard, exact: true },
  { path: '/erp/leads',        label: 'Leads',        icon: Bell, badge: 'leads' },
  { path: '/erp/clients',      label: 'Clients',      icon: Users },
  { path: '/erp/projects',     label: 'Projects',     icon: FolderKanban },
  { path: '/erp/requirements', label: 'Requirements', icon: ClipboardList },
  { path: '/erp/staff',        label: 'HR & Staff',   icon: UserCheck },
  { path: '/erp/finance',      label: 'Finance',      icon: Wallet },
  { path: '/erp/invoices',     label: 'Invoices',     icon: FileText },
  { path: '/erp/quotations',   label: 'Quotations',   icon: Receipt },
  { path: '/erp/nda',          label: 'NDAs',         icon: FileSignature },
  { path: '/erp/templates',    label: 'Templates',    icon: FileStack },
  { path: '/erp/services',     label: 'Services',     icon: Briefcase },
  { path: '/erp/qr-services',  label: 'QR Services',  icon: QrCode },
  { path: '/erp/messages',     label: 'Messages',     icon: MessageCircle, badge: 'messages' },
  { path: '/erp/analytics',    label: 'Analytics',    icon: BarChart3 },
  { path: '/erp/access-rules', label: 'Access Rules', icon: ShieldCheck },
  { path: '/erp/settings',     label: 'Settings',     icon: Settings },
];

// Matches both path-only and `?tab=` query links accurately
function isItemActive(itemPath, exact, location) {
  const [targetBase, targetQuery] = itemPath.split('?');
  if (targetQuery) {
    return location.pathname === targetBase && location.search === `?${targetQuery}`;
  }
  if (targetBase === '/erp/staff') {
    return location.pathname === '/erp/staff' && !location.search;
  }
  if (exact) {
    return location.pathname === targetBase;
  }
  return location.pathname === targetBase || location.pathname.startsWith(`${targetBase}/`);
}

export default function ERPSidebar({ badges = {}, collapsed }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [openGroups, setOpenGroups] = useState(() => ({
    'CRM & Clients': true,
    'Projects & Tasks': true,
    'HR & Staff': true,
    'Finance': true,
    'Sales & Documents': true,
    'Services': false,
    'Communication': true,
    'Reports': true,
    'Administration': false,
  }));

  const toggleGroup = (section) => {
    setOpenGroups(prev => ({ ...prev, [section]: !prev[section] }));
  };

  const handleLogout = async () => {
    await logout();
    navigate('/client-login');
  };

  // ── COLLAPSED MODE: Sculpted Curved SMART-Blue Icon Rail ──
  if (collapsed) {
    return (
      <aside className="erp-sidebar flex flex-col h-full transition-all duration-300"
        style={{
          width: 78,
          background: 'linear-gradient(180deg, rgba(6,18,44,0.97) 0%, rgba(3,9,23,0.98) 100%)',
          borderRight: '1px solid rgba(56,115,210,0.16)',
          position: 'relative',
          zIndex: 45,
          overflow: 'visible',
        }}>
        <style>{`
          .erp-rail-tip{position:absolute;left:calc(100% + 12px);top:50%;transform:translateY(-50%) translateX(-4px);padding:5px 10px;border-radius:8px;background:#0F172A;color:#fff;font-size:11px;font-weight:700;white-space:nowrap;pointer-events:none;opacity:0;box-shadow:0 8px 20px rgba(0,0,0,0.45);border:1px solid rgba(56,115,210,0.3);transition:opacity .15s,transform .15s;z-index:80}
          .erp-rail-link:hover .erp-rail-tip{opacity:1;transform:translateY(-50%) translateX(0)}
        `}</style>

        <div style={{ padding: '12px 8px 8px', display: 'flex', justifyContent: 'center', alignItems: 'center', height: 58, minHeight: 58 }}>
          <img
            src={company.logos.adminCollapsed}
            alt="SMART"
            style={{ height: 34, width: 'auto', maxWidth: 40, objectFit: 'contain', display: 'block' }}
            onError={e => { e.currentTarget.style.display = 'none'; }}
          />
        </div>

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflowY: 'auto', scrollbarWidth: 'none', padding: '4px 0 10px' }}>
          <div style={{ filter: 'drop-shadow(0 10px 22px rgba(0,102,255,0.28))', display: 'flex', flexDirection: 'column', width: 66 }}>
            <svg width="66" height="40" viewBox="0 0 66 40" style={{ display: 'block', flexShrink: 0 }} aria-hidden="true">
              <path d="M 0 0 C 10 18, 66 18, 66 40 L 0 40 Z" fill={RAIL_BLUE} />
            </svg>

            <nav style={{ background: RAIL_BLUE, padding: '4px 9px 6px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              {RAIL_ITEMS.map(({ path, label, icon: Icon, exact, badge }) => {
                const count = badge ? (badges[badge] || 0) : 0;
                const active = isItemActive(path, exact, location);
                return (
                  <NavLink key={path} to={path} end={exact} className="erp-rail-link" aria-label={label}
                    style={{
                      width: 38, height: 38, borderRadius: 12, position: 'relative',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                      textDecoration: 'none',
                      background: active ? '#FFFFFF' : 'transparent',
                      boxShadow: active ? '0 5px 14px rgba(10,20,45,0.25)' : 'none',
                      transition: 'all 0.15s ease',
                    }}>
                    <Icon size={17} strokeWidth={active ? 2.4 : 2} style={{ color: active ? RAIL_BLUE : 'rgba(255,255,255,0.82)' }} />
                    {count > 0 && (
                      <span style={{
                        position: 'absolute', top: 6, right: 6, width: 8, height: 8, borderRadius: '50%',
                        background: '#FBBF24', border: `2px solid ${active ? '#FFFFFF' : RAIL_BLUE}`,
                      }} />
                    )}
                    <span className="erp-rail-tip">{label}{count > 0 ? ` (${count})` : ''}</span>
                  </NavLink>
                );
              })}

              <div style={{ width: 24, height: 1, background: 'rgba(255,255,255,0.22)', margin: '3px 0' }} />

              <button type="button" onClick={handleLogout} className="erp-rail-link" aria-label="Sign Out"
                style={{
                  width: 38, height: 36, borderRadius: 12, border: 'none', cursor: 'pointer',
                  position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'transparent',
                }}>
                <LogOut size={16} style={{ color: 'rgba(255,255,255,0.86)' }} />
                <span className="erp-rail-tip">Sign Out</span>
              </button>
            </nav>

            <svg width="66" height="40" viewBox="0 0 66 40" style={{ display: 'block', flexShrink: 0 }} aria-hidden="true">
              <path d="M 0 0 L 66 0 C 66 22, 10 22, 0 40 Z" fill={RAIL_BLUE} />
            </svg>
          </div>
        </div>
      </aside>
    );
  }

  // ── EXPANDED MODE: Categorized Collapsible ERP Sidebar with Dark Water-Curve Active Tab ──
  return (
    <aside className="erp-sidebar flex flex-col h-full transition-all duration-300"
      style={{
        width: 214,
        background: 'linear-gradient(180deg, #071A45 0%, #051332 100%)',
        backdropFilter: 'blur(22px)',
        WebkitBackdropFilter: 'blur(22px)',
        borderRight: 'none',
        position: 'relative',
        overflow: 'visible',
      }}>
      <style>{`
        .erp-water-active {
          background: #040D1F !important;
          color: #FFFFFF !important;
          border-radius: 22px 0 0 22px !important;
          position: relative;
          z-index: 5;
        }
        .erp-water-active::before {
          content: '';
          position: absolute;
          top: -16px;
          right: 0;
          width: 16px;
          height: 16px;
          background: transparent;
          border-bottom-right-radius: 16px;
          box-shadow: 6px 6px 0 0 #040D1F;
          pointer-events: none;
        }
        .erp-water-active::after {
          content: '';
          position: absolute;
          bottom: -16px;
          right: 0;
          width: 16px;
          height: 16px;
          background: transparent;
          border-top-right-radius: 16px;
          box-shadow: 6px -6px 0 0 #040D1F;
          pointer-events: none;
        }
      `}</style>

      {/* Logo strip aligned flush with ERPTopbar (height: 58) */}
      <div className="flex items-center gap-2 px-3 border-b"
        style={{
          borderColor: 'rgba(56,115,210,0.2)',
          height: 58,
          minHeight: 58,
          background: 'linear-gradient(90deg, #050E24 0%, #07173B 100%)',
        }}>
        <img
          src={company.logos.admin}
          alt="SMART Pvt Ltd"
          style={{ height: 36, width: 'auto', maxWidth: 142, objectFit: 'contain', objectPosition: 'left center', display: 'block', flexShrink: 0 }}
          onError={(e) => {
            if (e.currentTarget.dataset.fb === 'done') {
              e.currentTarget.style.display = 'none';
              return;
            }
            e.currentTarget.dataset.fb = 'done';
            e.currentTarget.src = company.logos.adminFallback;
          }}
        />
      </div>

      {/* Categorized Collapsible Nav */}
      <nav className="flex-1 overflow-y-auto py-2.5 pl-2.5 pr-0" style={{ scrollbarWidth: 'none' }}>
        {NAV.map(({ section, collapsible = true, items }) => {
          const hasActiveChild = items.some(it => isItemActive(it.path, it.exact, location));
          const isOpen = !collapsible || openGroups[section] || hasActiveChild;
          return (
            <div key={section} className="mb-1.5">
              {collapsible && (
                <button
                  type="button"
                  onClick={() => toggleGroup(section)}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    background: 'none', border: 'none', cursor: 'pointer',
                    fontSize: 9, fontWeight: 700, color: hasActiveChild ? '#00D9FF' : 'rgba(148,168,200,0.6)',
                    textTransform: 'uppercase', letterSpacing: '1px',
                    padding: '6px 12px 4px 10px',
                  }}>
                  <span>{section}</span>
                  <ChevronDown size={11} style={{
                    transform: isOpen ? 'rotate(0deg)' : 'rotate(-90deg)',
                    transition: 'transform 0.15s ease',
                    opacity: 0.7,
                  }} />
                </button>
              )}

              {isOpen && items.map(({ path, label, icon: Icon, exact, badge }) => {
                const count = badge ? (badges[badge] || 0) : 0;
                const active = isItemActive(path, exact, location);
                return (
                  <NavLink
                    key={path}
                    to={path}
                    end={exact}
                    className={`erp-nav-item${active ? ' erp-water-active' : ''}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 9,
                      padding: '8px 12px',
                      borderRadius: active ? '22px 0 0 22px' : '12px 0 0 12px',
                      fontSize: 12,
                      fontWeight: active ? 800 : 600,
                      color: active ? '#FFFFFF' : '#9AB0D4',
                      textDecoration: 'none',
                      marginBottom: 1,
                      position: 'relative',
                      background: active ? '#040D1F' : 'transparent',
                      transition: 'color 0.15s ease, background 0.15s ease',
                    }}
                  >
                    <Icon size={14.5} strokeWidth={active ? 2.4 : 2} style={{ flexShrink: 0, color: active ? '#00D9FF' : '#8EA4C8' }} />
                    <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
                    {count > 0 && (
                      <span style={{
                        background: active ? 'linear-gradient(135deg,#0066FF,#00D9FF)' : 'rgba(0,102,255,0.32)',
                        color: '#fff', fontSize: 9, fontWeight: 800,
                        padding: '1px 6px', borderRadius: 20, minWidth: 18, textAlign: 'center', marginRight: 8,
                      }}>{count}</span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          );
        })}

        {/* Quick Links */}
        <div className="mt-2 pt-2 pr-2" style={{ borderTop: '1px solid rgba(56,115,210,0.16)' }}>
          <div style={{
            fontSize: 9, fontWeight: 700, color: 'rgba(148,168,200,0.5)',
            textTransform: 'uppercase', letterSpacing: '1px',
            padding: '4px 10px 3px',
          }}>Quick Links</div>
          {[
            { href: '/', label: 'Website', icon: Globe },
            { href: '/client-login', label: 'Client Portal', icon: ExternalLink },
            { href: '/staff-login', label: 'Staff Portal', icon: ExternalLink },
          ].map(link => (
            <a key={link.href} href={link.href} target="_blank" rel="noreferrer" style={{
              display: 'flex', alignItems: 'center', gap: 9, padding: '6px 10px',
              borderRadius: 9, fontSize: 11, fontWeight: 600, color: '#8EA4C8',
              textDecoration: 'none', transition: 'all 0.15s',
            }}
              onMouseEnter={e => { e.currentTarget.style.color = '#fff'; e.currentTarget.style.background = 'rgba(0,102,255,0.12)'; }}
              onMouseLeave={e => { e.currentTarget.style.color = '#8EA4C8'; e.currentTarget.style.background = 'transparent'; }}>
              <link.icon size={13} style={{ flexShrink: 0, opacity: 0.8 }} />
              <span style={{ flex: 1 }}>{link.label}</span>
              <ExternalLink size={10} style={{ opacity: 0.45 }} />
            </a>
          ))}
        </div>
      </nav>

      {/* Admin Footer */}
      <div className="flex items-center gap-2.5 px-3 py-2.5 erp-sidebar-footer"
        style={{
          borderTop: '1px solid rgba(56,115,210,0.18)',
          paddingBottom: typeof window !== 'undefined' && window.innerWidth < 768 ? 74 : 10,
        }}>
        <div style={{
          width: 30, height: 30, borderRadius: 8, flexShrink: 0,
          background: 'linear-gradient(135deg, #0066FF, #00D9FF)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontWeight: 800, fontSize: 12, color: '#fff',
          boxShadow: '0 3px 10px rgba(0,102,255,0.4)',
        }}>A</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            SMART Admin
          </div>
          <div style={{ fontSize: 9, color: '#00D9FF', fontWeight: 600 }}>Super Admin</div>
        </div>
        <button onClick={handleLogout} title="Sign out" className="sp-logout"
          style={{ color: '#F05A67', background: 'none', border: 'none', cursor: 'pointer', padding: 4, borderRadius: 6 }}>
          <LogOut size={14} />
        </button>
      </div>
    </aside>
  );
}
