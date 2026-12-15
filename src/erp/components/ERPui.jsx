// ─────────────────────────────────────────────────────────────────
//  SMART ERP — Shared UI Components
//  Dark 3D design system for all ERP pages
// ─────────────────────────────────────────────────────────────────
import React from 'react';
import { createPortal } from 'react-dom';

// ── Colors ────────────────────────────────────────────────────────
export const C = {
  bg:        '#030917',
  surface:   'rgba(8,19,46,0.82)',
  surfaceHi: 'rgba(13,30,68,0.92)',
  border:    'rgba(56,115,210,0.22)',
  borderHi:  'rgba(0,163,255,0.48)',
  text:      '#F8FAFC',
  muted:     '#8EA4C8',
  subtle:    '#CBD8EE',
  blue:      '#0066FF',
  cyan:      '#00D9FF',
  green:     '#18C77A',
  amber:     '#F5B942',
  red:       '#F05A67',
  violet:    '#8B5CF6',
};

// ── Status config ──────────────────────────────────────────────────
export const STATUS = {
  'New':                  { color: C.blue,   bg: 'rgba(0,102,255,0.12)',   border: 'rgba(0,102,255,0.3)',   label: 'New'                },
  'Accepted':             { color: C.green,  bg: 'rgba(24,199,122,0.12)', border: 'rgba(24,199,122,0.3)', label: 'Accepted'           },
  'Rejected':             { color: C.red,    bg: 'rgba(240,90,103,0.12)', border: 'rgba(240,90,103,0.3)', label: 'Rejected'           },
  'requirements_pending': { color: C.amber,  bg: 'rgba(245,185,66,0.12)', border: 'rgba(245,185,66,0.3)', label: 'Requirements'       },
  'quotation_sent':       { color: C.cyan,   bg: 'rgba(0,217,255,0.1)',   border: 'rgba(0,217,255,0.3)',  label: 'Quote Sent'         },
  'quotation_accepted':   { color: C.violet, bg: 'rgba(139,92,246,0.12)', border: 'rgba(139,92,246,0.3)', label: 'Quote Accepted'     },
  'advance_paid':         { color: C.green,  bg: 'rgba(24,199,122,0.12)', border: 'rgba(24,199,122,0.3)', label: 'Advance Paid'       },
  'Assigned':             { color: C.violet, bg: 'rgba(139,92,246,0.12)', border: 'rgba(139,92,246,0.3)', label: 'Assigned'           },
  'On Hold':              { color: C.amber,  bg: 'rgba(245,185,66,0.12)', border: 'rgba(245,185,66,0.3)', label: 'On Hold'            },
  'In Progress':          { color: C.blue,   bg: 'rgba(0,102,255,0.12)',  border: 'rgba(0,102,255,0.3)',  label: 'In Progress'        },
  'Completed':            { color: C.green,  bg: 'rgba(24,199,122,0.12)', border: 'rgba(24,199,122,0.3)', label: 'Completed'          },
  'Paid':                 { color: C.green,  bg: 'rgba(24,199,122,0.12)', border: 'rgba(24,199,122,0.3)', label: 'Paid'               },
  'Pending':              { color: C.amber,  bg: 'rgba(245,185,66,0.12)', border: 'rgba(245,185,66,0.3)', label: 'Pending'            },
  'active':               { color: C.green,  bg: 'rgba(24,199,122,0.12)', border: 'rgba(24,199,122,0.3)', label: 'Active'             },
  'archived':             { color: C.muted,  bg: 'rgba(145,160,188,0.1)', border: 'rgba(145,160,188,0.3)',label: 'Archived'           },
  'inactive':             { color: C.muted,  bg: 'rgba(145,160,188,0.1)', border: 'rgba(145,160,188,0.3)',label: 'Inactive'           },
  'blocked':              { color: C.red,    bg: 'rgba(240,90,103,0.14)', border: 'rgba(240,90,103,0.4)', label: 'Blocked'            },
  'busy':                 { color: C.amber,  bg: 'rgba(245,185,66,0.12)', border: 'rgba(245,185,66,0.3)', label: 'Busy'               },
  'on-leave':             { color: C.muted,  bg: 'rgba(145,160,188,0.1)', border: 'rgba(145,160,188,0.3)',label: 'On Leave'           },
  'draft':                { color: C.muted,  bg: 'rgba(145,160,188,0.1)', border: 'rgba(145,160,188,0.3)',label: 'Draft'              },
  'sent':                 { color: C.cyan,   bg: 'rgba(0,217,255,0.1)',   border: 'rgba(0,217,255,0.3)',  label: 'Sent'               },
  // Quotation lifecycle (stored capitalized on the quotation doc)
  'Draft':                { color: C.muted,  bg: 'rgba(145,160,188,0.1)', border: 'rgba(145,160,188,0.3)',label: 'Draft'              },
  'Sent':                 { color: C.cyan,   bg: 'rgba(0,217,255,0.1)',   border: 'rgba(0,217,255,0.3)',  label: 'Sent'               },
};

// ── Badge ──────────────────────────────────────────────────────────
export function ERPBadge({ status, label, size = 'sm' }) {
  const cfg = STATUS[status] || { color: C.muted, bg: 'rgba(145,160,188,0.1)', border: 'rgba(145,160,188,0.3)', label: status };
  const text = label || cfg.label;
  return (
    <span style={{
      display: 'inline-block',
      padding: size === 'sm' ? '2px 9px' : '4px 12px',
      borderRadius: 20,
      fontSize: size === 'sm' ? 10 : 11,
      fontWeight: 700,
      color: cfg.color,
      background: cfg.bg,
      border: `1px solid ${cfg.border}`,
      whiteSpace: 'nowrap',
    }}>{text}</span>
  );
}

// ── Panel ──────────────────────────────────────────────────────────
export function ERPPanel({ children, style = {}, className = '' }) {
  return (
    <div className={`erp-panel ${className}`} style={{
      background: 'linear-gradient(180deg, rgba(11,25,58,0.86) 0%, rgba(6,15,38,0.92) 100%)',
      border: `1px solid ${C.border}`,
      borderRadius: 18,
      backdropFilter: 'blur(16px)',
      WebkitBackdropFilter: 'blur(16px)',
      boxShadow: '0 10px 30px rgba(2,8,23,0.45), inset 0 1px 0 rgba(255,255,255,0.05)',
      overflow: 'hidden',
      position: 'relative',
      ...style,
    }}>
      {/* Top shimmer */}
      <div style={{
        position: 'absolute', top: 0, left: 0, right: 0, height: 1,
        background: 'linear-gradient(90deg, transparent, rgba(56,189,248,0.38), transparent)',
        pointerEvents: 'none',
      }} />
      {children}
    </div>
  );
}

// ── Icon Helper ────────────────────────────────────────────────────
function renderERPIcon(icon, defaultSize = 16, defaultColor = C.cyan) {
  if (!icon) return null;
  if (typeof icon === 'string') return icon;
  if (React.isValidElement(icon)) return icon;
  if (typeof icon === 'function' || (typeof icon === 'object' && icon !== null && (icon.$$typeof || icon.render))) {
    const IconComponent = icon;
    return <IconComponent size={defaultSize} color={defaultColor} style={{ flexShrink: 0 }} />;
  }
  return null;
}

// ── Panel Header ───────────────────────────────────────────────────
export function ERPPanelHeader({ title, action, icon }) {
  return (
    <div style={{
      padding: '13px 16px',
      borderBottom: `1px solid ${C.border}`,
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {icon && (
          <span style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center' }}>
            {renderERPIcon(icon, 15, C.cyan)}
          </span>
        )}
        <span style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{title}</span>
      </div>
      {action && (
        <span style={{ fontSize: 10, color: C.cyan, cursor: 'pointer', fontWeight: 600 }}>
          {action}
        </span>
      )}
    </div>
  );
}

// ── Stat Card (Executive Glass + optional Sparkline) ──────────────
export function ERPStatCard({ icon, value, label, change, changeUp, color = C.blue, bg, onClick, spark = true }) {
  const [hovered, setHovered] = React.useState(false);
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        background: `linear-gradient(145deg, ${color}26 0%, rgba(8,19,46,0.92) 62%, ${color}12 100%)`,
        border: `1px solid ${hovered ? `${color}88` : `${color}45`}`,
        borderRadius: 15, padding: '11px 14px',
        backdropFilter: 'blur(14px)',
        WebkitBackdropFilter: 'blur(14px)',
        position: 'relative', overflow: 'hidden',
        cursor: onClick ? 'pointer' : 'default',
        boxShadow: hovered
          ? `0 12px 28px rgba(2,8,23,0.5), 0 0 22px ${color}33, inset 0 1px 0 rgba(255,255,255,0.12)`
          : `0 6px 18px rgba(2,8,23,0.34), inset 0 1px 0 rgba(255,255,255,0.06)`,
        transition: 'box-shadow 0.25s ease, border-color 0.25s ease',
      }}>
      {/* Top shimmer */}
      <div style={{
        position: 'absolute', top: 0, left: 0, right: 0, height: 1,
        background: `linear-gradient(90deg, transparent, ${color}AA, transparent)`,
      }} />
      {/* Ambient corner glow */}
      <div style={{
        position: 'absolute', top: -20, right: -20,
        width: 90, height: 90, borderRadius: '50%',
        background: bg || `${color}22`,
        filter: 'blur(24px)',
        transition: 'opacity 0.3s',
        opacity: hovered ? 1 : 0.6,
      }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, position: 'relative' }}>
        <div style={{
          width: 34, height: 34, borderRadius: 10, flexShrink: 0,
          background: `linear-gradient(135deg, ${color}44, ${color}18)`,
          border: `1px solid ${color}66`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 16, boxShadow: `0 4px 12px ${color}30`,
        }}>{renderERPIcon(icon, 16, '#ffffff')}</div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 10.5, fontWeight: 600, color: C.subtle, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: '#ffffff', lineHeight: 1.1, marginTop: 1 }}>{value}</div>
        </div>
      </div>

      {/* Compact sparkline + trend footer */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 7, gap: 6, position: 'relative' }}>
        {spark ? (
          <svg width="72" height="18" viewBox="0 0 86 26" fill="none" style={{ opacity: 0.9, flexShrink: 0 }} aria-hidden="true">
            <path d="M2 21 C 12 21, 14 11, 24 14 C 33 17, 36 6, 46 11 C 56 16, 61 5, 71 9 C 77 11, 80 4, 84 3"
              stroke={color} strokeWidth="2.6" strokeLinecap="round" fill="none" />
            <circle cx="84" cy="3" r="2.8" fill="#ffffff" stroke={color} strokeWidth="1.5" />
          </svg>
        ) : <span />}
        {change && (
          <div style={{ fontSize: 9.5, color: changeUp === false ? C.red : C.green, fontWeight: 700, textAlign: 'right', whiteSpace: 'nowrap' }}>
            {changeUp === false ? '↓' : '↑'} {change}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Button ─────────────────────────────────────────────────────────
export function ERPBtn({ children, onClick, variant = 'primary', size = 'md', disabled, title, type, style = {} }) {
  const [hovered, setHovered] = React.useState(false);
  const variants = {
    primary: {
      background: hovered ? 'linear-gradient(135deg,#0052CC,#0066FF)' : 'linear-gradient(135deg,#0066FF,#1787FF)',
      color: '#fff', border: 'none',
      boxShadow: hovered ? '0 6px 20px rgba(0,102,255,0.5)' : '0 4px 14px rgba(0,102,255,0.35)',
    },
    secondary: {
      background: hovered ? 'rgba(32,52,93,0.7)' : 'rgba(10,24,56,0.8)',
      color: '#C4D6ED', border: `1px solid ${C.border}`,
    },
    danger: {
      background: hovered ? 'rgba(240,90,103,0.25)' : 'rgba(240,90,103,0.15)',
      color: C.red, border: '1px solid rgba(240,90,103,0.3)',
    },
    success: {
      background: hovered ? 'rgba(24,199,122,0.25)' : 'rgba(24,199,122,0.15)',
      color: C.green, border: '1px solid rgba(24,199,122,0.3)',
    },
    ghost: {
      background: hovered ? 'rgba(32,52,93,0.4)' : 'transparent',
      color: C.muted, border: `1px solid ${hovered ? C.border : 'transparent'}`,
    },
  };
  const sizes = {
    sm: { padding: '5px 12px', fontSize: 11 },
    md: { padding: '8px 16px', fontSize: 12 },
    lg: { padding: '11px 22px', fontSize: 13 },
  };
  return (
    <button
      className="erp-btn"
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        ...variants[variant],
        ...sizes[size],
        borderRadius: 10, fontWeight: 700, cursor: disabled ? 'not-allowed' : 'pointer',
        transition: 'all 0.15s', opacity: disabled ? 0.5 : 1,
        display: 'inline-flex', alignItems: 'center', gap: 6,
        ...style,
      }}>
      {children}
    </button>
  );
}

// ── Input ──────────────────────────────────────────────────────────
export function ERPInput({ label, value, onChange, placeholder, type='text', required, style={} }) {
  const [focused, setFocused] = React.useState(false);
  return (
    <div style={style}>
      {label && <label style={{ display:'block', fontSize:11, fontWeight:600, color:C.subtle, marginBottom:6 }}>
        {label}{required && <span style={{ color:C.red, marginLeft:3 }}>*</span>}
      </label>}
      <input
        className="erp-field"
        type={type} value={value} onChange={onChange} placeholder={placeholder}
        required={required}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{
          width:'100%', background:'rgba(10,24,56,0.8)',
          border: `1px solid ${focused ? 'rgba(0,102,255,0.5)' : C.border}`,
          borderRadius:10, padding:'9px 14px', color:C.text, fontSize:12,
          outline:'none', boxSizing:'border-box',
          transition:'border-color 0.15s',
        }}
      />
    </div>
  );
}

// ── Textarea ───────────────────────────────────────────────────────
export function ERPTextarea({ label, value, onChange, placeholder, rows=3, required, style={} }) {
  const [focused, setFocused] = React.useState(false);
  return (
    <div style={style}>
      {label && <label style={{ display:'block', fontSize:11, fontWeight:600, color:C.subtle, marginBottom:6 }}>
        {label}{required && <span style={{ color:C.red, marginLeft:3 }}>*</span>}
      </label>}
      <textarea
        className="erp-field"
        value={value} onChange={onChange} placeholder={placeholder}
        rows={rows} required={required}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{
          width:'100%', background:'rgba(10,24,56,0.8)',
          border: `1px solid ${focused ? 'rgba(0,102,255,0.5)' : C.border}`,
          borderRadius:10, padding:'9px 14px', color:C.text, fontSize:12,
          outline:'none', resize:'none', boxSizing:'border-box',
          transition:'border-color 0.15s', fontFamily:'inherit',
        }}
      />
    </div>
  );
}

// ── Select ─────────────────────────────────────────────────────────
export function ERPSelect({ label, value, onChange, options=[], placeholder, required, style={} }) {
  const [focused, setFocused] = React.useState(false);
  return (
    <div style={style}>
      {label && <label style={{ display:'block', fontSize:11, fontWeight:600, color:C.subtle, marginBottom:6 }}>
        {label}{required && <span style={{ color:C.red, marginLeft:3 }}>*</span>}
      </label>}
      <select
        className="erp-field"
        value={value} onChange={onChange} required={required}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={{
          width:'100%', background:'rgba(10,24,56,0.8)',
          border: `1px solid ${focused ? 'rgba(0,102,255,0.5)' : C.border}`,
          borderRadius:10, padding:'9px 14px', color: value ? C.text : C.muted, fontSize:12,
          outline:'none', boxSizing:'border-box', cursor:'pointer',
          transition:'border-color 0.15s', appearance:'none',
        }}>
        {placeholder && <option value="">{placeholder}</option>}
        {options.map(o => (
          <option key={o.value||o} value={o.value||o} style={{ background:'#0A1838' }}>
            {o.label||o}
          </option>
        ))}
      </select>
    </div>
  );
}

// ── Avatar ─────────────────────────────────────────────────────────
export function ERPAvatar({ name='?', color='#0066FF', size=32, src=null }) {
  const [imgError, setImgError] = React.useState(false);
  const initial = name?.[0]?.toUpperCase() || '?';

  if (src && !imgError) {
    return (
      <img
        src={src}
        alt={name}
        onError={() => setImgError(true)}
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.28,
          objectFit: 'cover',
          border: `1.5px solid ${color}55`,
          boxShadow: `0 3px 10px ${color}30`,
          flexShrink: 0,
          display: 'block',
        }}
      />
    );
  }
  return (
    <div style={{
      width: size, height: size, borderRadius: size * 0.28,
      background: `linear-gradient(135deg, ${color}, ${color}99)`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      color: '#fff', fontWeight: 800, fontSize: size * 0.38,
      boxShadow: `0 3px 10px ${color}40`, flexShrink: 0,
    }}>{initial}</div>
  );
}

// ── Table ──────────────────────────────────────────────────────────
export function ERPTable({ headers=[], rows=[], onRowClick }) {
  const [hovered, setHovered] = React.useState(null);
  return (
    <table style={{ width:'100%', borderCollapse:'collapse' }}>
      <thead>
        <tr>
          {headers.map((h, i) => (
            <th key={i} style={{
              padding:'10px 16px', fontSize:10, fontWeight:700,
              textTransform:'uppercase', letterSpacing:'0.8px',
              color:C.muted, textAlign:'left',
              background:'rgba(10,24,56,0.5)',
              borderBottom:`1px solid ${C.border}`,
            }}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}
            className="erp-table-row"
            onClick={() => onRowClick && onRowClick(row)}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
            style={{
              cursor: onRowClick ? 'pointer' : 'default',
              background: hovered === i ? 'rgba(0,102,255,0.05)' : 'transparent',
              transition: 'background 0.1s',
            }}>
            {row.cells?.map((cell, j) => (
              <td key={j} style={{
                padding:'11px 16px', fontSize:12,
                borderTop:`1px solid ${C.border}30`,
                color: C.subtle,
              }}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Empty state ────────────────────────────────────────────────────
export function ERPEmpty({ icon='📭', title, sub, action, from='#0066FF', to='#00D9FF' }) {
  return (
    <div style={{ padding:'48px 24px', textAlign:'center' }}>
      <div style={{ position:'relative', width:96, height:96, margin:'0 auto 16px', display:'flex', alignItems:'center', justifyContent:'center' }}>
        {/* soft glow blob */}
        <div style={{
          position:'absolute', inset:0, borderRadius:'50%',
          background:`radial-gradient(circle, ${to}55, transparent 70%)`, filter:'blur(18px)', opacity:0.55,
        }} />
        {/* pulsing rings */}
        <span className="sp-ring" style={{ position:'absolute', width:70, height:70, borderRadius:'50%', border:`1.5px solid ${to}66` }} />
        <span className="sp-ring" style={{ position:'absolute', width:70, height:70, borderRadius:'50%', border:`1.5px solid ${from}55`, animationDelay:'1.3s' }} />
        {/* floating gradient disc */}
        <div className="sp-float" style={{
          position:'relative', width:64, height:64, borderRadius:'50%',
          background:`linear-gradient(135deg, ${from}, ${to})`,
          display:'flex', alignItems:'center', justifyContent:'center',
          boxShadow:`0 10px 26px -6px ${to}aa`,
        }}>
          {renderERPIcon(icon, 30, '#fff')}
        </div>
      </div>
      <div style={{ fontSize:14, fontWeight:700, color:C.text, marginBottom:6 }}>{title}</div>
      {sub && <div style={{ fontSize:12, color:C.muted, maxWidth:280, margin:'0 auto' }}>{sub}</div>}
      {action && <div style={{ marginTop:16 }}>{action}</div>}
    </div>
  );
}

// ── Modal ──────────────────────────────────────────────────────────
export function ERPModal({ isOpen, onClose, title, children, width=520 }) {
  if (!isOpen) return null;
  // Portal to <body>: the ERP page wrapper carries a `transform` for the 3D
  // tilt, which would otherwise become the containing block for position:fixed
  // and drop the modal into the middle of a tall form (cut off / misaligned).
  return createPortal(
    <div style={{
      position:'fixed', inset:0, zIndex:200,
      background:'rgba(0,0,0,0.75)', backdropFilter:'blur(8px)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:'clamp(8px, 2.5vw, 16px)',
    // An add/edit box only closes from its own Close / Save / ✕ button —
    // a click outside must never throw away what is being typed.
    }}>
      <div className="erp-modal-card" style={{
        width:'100%', maxWidth:width, maxHeight:'90vh',
        background:'rgba(6,17,43,0.98)',
        border:'1px solid rgba(32,52,93,0.6)',
        borderRadius:18,
        boxShadow:'0 25px 80px rgba(0,0,0,0.6)',
        overflow:'hidden', display:'flex', flexDirection:'column',
        position:'relative',
      }}>
        {/* Top glow */}
        <div style={{
          position:'absolute', top:0, left:0, right:0, height:1,
          background:'linear-gradient(90deg, transparent, rgba(0,217,255,0.5), transparent)',
        }} />
        {/* Header */}
        <div style={{
          padding:'16px 20px', borderBottom:'1px solid rgba(32,52,93,0.5)',
          display:'flex', alignItems:'center', justifyContent:'space-between',
        }}>
          <span style={{ fontSize:14, fontWeight:700, color:'#fff' }}>{title}</span>
          <button onClick={onClose} style={{
            background:'rgba(32,52,93,0.5)', border:'none', borderRadius:8,
            color:'#91A0BC', cursor:'pointer', padding:'5px 8px', fontSize:12,
          }}>✕</button>
        </div>
        {/* Body */}
        <div style={{ overflowY:'auto', flex:1, padding:'clamp(14px, 3vw, 20px)' }}>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}

// ── Progress bar ───────────────────────────────────────────────────
export function ERPProgress({ value=0, color=C.blue }) {
  return (
    <div style={{ height:6, background:'rgba(32,52,93,0.5)', borderRadius:4, overflow:'hidden' }}>
      <div style={{
        height:'100%', width:`${Math.min(100, value)}%`,
        background:`linear-gradient(90deg, ${color}, ${color}bb)`,
        borderRadius:4, transition:'width 0.5s ease',
      }} />
    </div>
  );
}

// ── Frosted Glass Slide-Over Drawer (Image 5 + Video UX) ───────────
export function ERPSlideDrawer({ isOpen, onClose, title, subtitle, width = 500, children, headerAction }) {
  if (!isOpen) return null;
  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        background: 'rgba(2, 8, 22, 0.62)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex', justifyContent: 'flex-end',
        padding: 12,
      }}>
      <style>{`
        @keyframes erpDrawerSlideIn {
          from { opacity: 0; transform: translateX(36px) scale(0.985); }
          to { opacity: 1; transform: translateX(0) scale(1); }
        }
      `}</style>
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: `min(${width}px, calc(100vw - 24px))`,
          height: '100%',
          background: 'linear-gradient(155deg, rgba(16,38,84,0.88) 0%, rgba(7,18,44,0.94) 55%, rgba(9,24,58,0.90) 100%)',
          border: '1px solid rgba(96,165,250,0.28)',
          boxShadow: 'inset 1.5px 1.5px 0 rgba(186,230,253,0.34), -16px 0 48px rgba(0,0,0,0.65)',
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          borderRadius: 20,
          display: 'flex', flexDirection: 'column',
          overflow: 'hidden', position: 'relative',
          animation: 'erpDrawerSlideIn 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
        }}>
        {/* Luminous top-edge highlight (Image 5) */}
        <div style={{
          position: 'absolute', top: 0, left: 0, right: 0, height: 1.5,
          background: 'linear-gradient(90deg, rgba(186,230,253,0.7), rgba(0,217,255,0.45) 45%, transparent 90%)',
          pointerEvents: 'none',
        }} />
        {/* Header */}
        <div style={{
          padding: '16px 20px',
          borderBottom: '1px solid rgba(56,115,210,0.22)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
          flexShrink: 0,
        }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
            {subtitle && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{subtitle}</div>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {headerAction}
            <button type="button" onClick={onClose} style={{
              width: 30, height: 30, borderRadius: 9,
              background: 'rgba(32,52,93,0.5)', border: '1px solid rgba(96,165,250,0.2)',
              color: '#C4D6ED', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 13, fontWeight: 700,
            }}>✕</button>
          </div>
        </div>
        {/* Scrollable body */}
        <div style={{ overflowY: 'auto', flex: 1, padding: '18px 20px' }}>
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}
