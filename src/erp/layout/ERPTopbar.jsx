import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Search, Menu, X, ChevronRight, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEFAULT_ACCENT } from '../config/moduleAccents';

const hexA = (hex, a) => {
  const h = hex.replace('#', '');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

export default function ERPTopbar({ title, subtitle, onToggleSidebar, sidebarCollapsed, notifications = [], onMarkAllRead, onNotifClick, actions, accent = DEFAULT_ACCENT }) {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [showNotifs, setShowNotifs] = useState(false);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const unreadCount = notifications.filter(n => !n.read).length;
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;

  const handleMobileLogout = async () => {
    await logout();
    navigate('/admin');
  };

  return (
    <header style={{
      background: 'rgba(4,13,31,0.7)',
      backdropFilter: 'blur(16px)',
      borderBottom: '1px solid rgba(32,52,93,0.4)',
      padding: isMobile ? '10px 14px' : '12px 24px',
      display: 'flex',
      alignItems: 'center',
      gap: isMobile ? 10 : 16,
      position: 'sticky',
      top: 0,
      zIndex: 40,
      minHeight: isMobile ? 52 : 64,
    }}>
      {/* Sidebar toggle — hidden on mobile (bottom nav handles nav) */}
      {!isMobile && (
        <button onClick={onToggleSidebar}
          style={{ color: '#91A0BC', background: 'none', border: 'none', cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex' }}
          onMouseEnter={e => e.currentTarget.style.background='rgba(32,52,93,0.5)'}
          onMouseLeave={e => e.currentTarget.style.background='none'}>
          {sidebarCollapsed ? <ChevronRight size={18} /> : <Menu size={18} />}
        </button>
      )}

      {/* Page title */}
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: isMobile ? 15 : 16, fontWeight: 800, color: '#fff', lineHeight: 1.2 }}>{title}</div>
        <div className="sp-grad-move" style={{
          height: 2,
          width: isMobile ? 40 : 70,
          borderRadius: 3,
          marginTop: 4,
          background: `linear-gradient(90deg, ${accent.from}, ${accent.to}, #8B5CF6, ${accent.from})`,
          boxShadow: `0 0 10px ${hexA(accent.to, 0.7)}`
        }} />
        {!isMobile && subtitle && <div style={{ fontSize: 11, color: '#91A0BC', marginTop: 5 }}>{subtitle}</div>}
      </div>

      {/* Mobile search toggle */}
      {isMobile && showSearch && (
        <div style={{ flex: 1, position: 'relative' }}>
          <Search size={12} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: '#91A0BC', pointerEvents: 'none' }} />
          <input
            autoFocus
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search..."
            style={{
              background: 'rgba(10,24,56,0.9)',
              border: '1px solid rgba(0,102,255,0.4)',
              borderRadius: 8, padding: '6px 10px 6px 26px',
              color: '#C4D6ED', fontSize: 12, width: '100%', outline: 'none',
            }}
          />
          <button onClick={() => { setShowSearch(false); setSearch(''); }}
            style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#91A0BC', cursor: 'pointer', padding: 2 }}>
            <X size={12} />
          </button>
        </div>
      )}

      {/* Desktop search */}
      {!isMobile && (
        <div style={{ position: 'relative' }}>
          <Search size={13} style={{
            position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)',
            color: '#91A0BC', pointerEvents: 'none'
          }} />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search..."
            style={{
              background: 'rgba(10,24,56,0.8)',
              border: '1px solid rgba(32,52,93,0.6)',
              borderRadius: 10, padding: '7px 14px 7px 30px',
              color: '#C4D6ED', fontSize: 12, width: 180, outline: 'none',
            }}
            onFocus={e => e.target.style.borderColor='rgba(0,102,255,0.5)'}
            onBlur={e => e.target.style.borderColor='rgba(32,52,93,0.6)'}
          />
        </div>
      )}

      {/* Mobile search icon (when search box not open) */}
      {isMobile && !showSearch && (
        <button onClick={() => setShowSearch(true)}
          style={{ background: 'none', border: 'none', color: '#91A0BC', cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex' }}>
          <Search size={16} />
        </button>
      )}

      {/* Notifications bell */}
      <div style={{ position: 'relative' }}>
        <button onClick={() => setShowNotifs(!showNotifs)}
          style={{
            background: 'rgba(10,24,56,0.8)', border: '1px solid rgba(32,52,93,0.6)',
            borderRadius: isMobile ? 8 : 10, padding: isMobile ? '6px 8px' : '7px 10px', cursor: 'pointer', display: 'flex',
            color: '#91A0BC', position: 'relative',
          }}
          onMouseEnter={e => { e.currentTarget.style.borderColor='rgba(0,102,255,0.4)'; e.currentTarget.style.color='#fff'; }}
          onMouseLeave={e => { e.currentTarget.style.borderColor='rgba(32,52,93,0.6)'; e.currentTarget.style.color='#91A0BC'; }}>
          <Bell size={isMobile ? 16 : 15} />
          {unreadCount > 0 && (
            <span style={{
              position: 'absolute', top: -4, right: -4,
              width: 16, height: 16, borderRadius: '50%',
              background: 'linear-gradient(135deg, #0066FF, #00D9FF)',
              color: '#fff', fontSize: 9, fontWeight: 800,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: '2px solid #040D1F'
            }}>{unreadCount}</span>
          )}
        </button>

        {/* Notification dropdown */}
        {showNotifs && (
          <div style={{
            position: 'fixed',
            right: isMobile ? 8 : 0,
            top: isMobile ? 60 : 'auto',
            marginTop: isMobile ? 0 : 8,
            width: isMobile ? 'calc(100vw - 16px)' : 300,
            maxHeight: isMobile ? '70vh' : 360,
            background: 'rgba(6,17,43,0.98)', backdropFilter: 'blur(20px)',
            border: '1px solid rgba(32,52,93,0.6)', borderRadius: 14,
            boxShadow: '0 20px 60px rgba(0,0,0,0.5)',
            overflow: 'hidden', zIndex: 100,
          }}>
            <div style={{
              padding: '12px 16px', borderBottom: '1px solid rgba(32,52,93,0.5)',
              display: 'flex', alignItems: 'center', justifyContent: 'space-between'
            }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#fff' }}>Notifications</span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {unreadCount > 0 && (
                  <span
                    onClick={() => onMarkAllRead && onMarkAllRead()}
                    style={{ fontSize: 10, color: '#00D9FF', cursor: 'pointer', fontWeight: 600 }}>
                    Mark all read
                  </span>
                )}
                <button onClick={() => setShowNotifs(false)}
                  style={{ background: 'none', border: 'none', color: '#91A0BC', cursor: 'pointer', padding: 2 }}>
                  <X size={14} />
                </button>
              </div>
            </div>
            <div style={{ maxHeight: isMobile ? 'calc(70vh - 50px)' : 300, overflowY: 'auto' }}>
              {notifications.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: '#91A0BC', fontSize: 12 }}>
                  No notifications
                </div>
              ) : notifications.map((n, i) => (
                <div key={i} onClick={() => { setShowNotifs(false); onNotifClick && onNotifClick(n); }} style={{
                  padding: '10px 16px', borderTop: i > 0 ? '1px solid rgba(32,52,93,0.3)' : 'none',
                  background: n.read ? 'transparent' : 'rgba(0,102,255,0.05)',
                  cursor: 'pointer', transition: 'all 0.15s ease',
                }}
                  onMouseEnter={e => { e.currentTarget.style.background='rgba(0,102,255,0.12)'; e.currentTarget.style.boxShadow='inset 3px 0 0 rgba(0,102,255,0.7)'; }}
                  onMouseLeave={e => { e.currentTarget.style.background=n.read?'transparent':'rgba(0,102,255,0.05)'; e.currentTarget.style.boxShadow='none'; }}
                >
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <span style={{ fontSize: 14 }}>{n.icon || '🔔'}</span>
                    <div>
                      <div style={{ fontSize: 11, color: '#C4D6ED', lineHeight: 1.4 }}>{n.text}</div>
                      <div style={{ fontSize: 10, color: '#91A0BC', marginTop: 2 }}>{n.time}</div>
                    </div>
                    {!n.read && (
                      <div style={{
                        width: 6, height: 6, borderRadius: '50%',
                        background: '#0066FF', marginLeft: 'auto', marginTop: 4, flexShrink: 0
                      }} />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Mobile Sign Out button */}
      {isMobile && (
        <button
          onClick={handleMobileLogout}
          title="Sign out"
          aria-label="Sign out"
          style={{
            background: 'rgba(240,90,103,0.14)',
            border: '1px solid rgba(240,90,103,0.35)',
            borderRadius: 8,
            padding: '6px 8px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            color: '#F05A67',
          }}
        >
          <LogOut size={15} />
        </button>
      )}

      {/* Custom action buttons */}
      {actions && <div style={{ display: 'flex', gap: 8 }}>{actions}</div>}
    </header>
  );
}
