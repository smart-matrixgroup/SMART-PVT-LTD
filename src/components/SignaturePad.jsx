import React, { useRef, useEffect, useState } from 'react';
import { RotateCcw, PenTool } from 'lucide-react';

/**
 * Touch + mouse E-Signature pad.
 * Renders crisp strokes on Retina/mobile screens and emits a transparent PNG data URL.
 */
export default function SignaturePad({ value = '', onChange, height = 140 }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const hasInk = useRef(false);
  const [empty, setEmpty] = useState(!value);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = cv.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width || 360));
    cv.width = w * dpr;
    cv.height = height * dpr;
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0B1F3A';
    ctx.lineWidth = 2.4;

    if (value) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, w, height);
        hasInk.current = true;
        setEmpty(false);
      };
      img.src = value;
    }
  }, [height]);

  const pointOf = (e) => {
    const cv = canvasRef.current;
    const rect = cv.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  };

  const start = (e) => {
    e.preventDefault();
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const pt = pointOf(e);
    drawing.current = true;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const move = (e) => {
    if (!drawing.current) return;
    e.preventDefault();
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const pt = pointOf(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    hasInk.current = true;
    if (empty) setEmpty(false);
  };

  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const cv = canvasRef.current;
    if (cv && hasInk.current && onChange) {
      onChange(cv.toDataURL('image/png'));
    }
  };

  const clear = () => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    hasInk.current = false;
    setEmpty(true);
    if (onChange) onChange('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{
        position: 'relative',
        borderRadius: 12,
        overflow: 'hidden',
        background: '#ffffff',
        border: '1.5px dashed rgba(99,102,241,0.45)',
        boxShadow: 'inset 0 2px 8px rgba(15,23,42,0.06)',
      }}>
        <canvas
          ref={canvasRef}
          style={{
            width: '100%',
            height,
            display: 'block',
            touchAction: 'none',
            cursor: 'crosshair',
          }}
          onMouseDown={start}
          onMouseMove={move}
          onMouseUp={end}
          onMouseLeave={end}
          onTouchStart={start}
          onTouchMove={move}
          onTouchEnd={end}
        />
        {empty && (
          <div style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            color: '#94A3B8',
            fontSize: 12,
            fontWeight: 600,
          }}>
            <PenTool size={14} /> Sign here with finger or mouse
          </div>
        )}
        <div style={{
          position: 'absolute',
          left: 14,
          right: 14,
          bottom: 22,
          height: 1,
          background: 'rgba(148,163,184,0.35)',
          pointerEvents: 'none',
        }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 10.5, color: '#94A3B8' }}>
          Digital signature will be attached to your accepted quotation
        </span>
        <button
          type="button"
          onClick={clear}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '4px 10px',
            borderRadius: 8,
            border: '1px solid rgba(255,255,255,0.14)',
            background: 'rgba(255,255,255,0.06)',
            color: '#CBD5E1',
            fontSize: 11,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          <RotateCcw size={11} /> Clear
        </button>
      </div>
    </div>
  );
}
