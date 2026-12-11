import { jsPDF } from 'jspdf';
import { DEFAULT_BANK_DETAILS, QUOTATION_LETTERHEAD } from '../../config/company';
import { pdfSafe } from './reportPdf';
import { toInt } from '../money';

const NAVY = [15, 59, 104];
const BLUE = [14, 115, 185];
const DARK = [25, 34, 48];
const MUTED = [95, 108, 125];
const LINE = [208, 219, 232];
const TINT = [242, 246, 251];
const WHITE = [255, 255, 255];

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function wordsUnder1000(n) {
  if (!n) return '';
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (rem) {
    if (rem < 20) parts.push(ONES[rem]);
    else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(o ? `${TENS[t]}-${ONES[o]}` : TENS[t]);
    }
  }
  return parts.join(' ');
}

export function numberToWordsLKR(amount) {
  const num = Math.max(0, Math.round(Number(amount) || 0));
  if (num === 0) return 'Sri Lankan Rupees Zero Only.';
  const scales = [
    [1_000_000_000, 'Billion'],
    [1_000_000, 'Million'],
    [1_000, 'Thousand'],
    [1, ''],
  ];
  let rem = num;
  const out = [];
  for (const [div, label] of scales) {
    const q = Math.floor(rem / div);
    if (q > 0) {
      out.push(label ? `${wordsUnder1000(q)} ${label}` : wordsUnder1000(q));
      rem %= div;
    }
  }
  return `Sri Lankan Rupees ${out.join(' ')} Only.`;
}

function loadLogoDataUrl(src, stripOuterBg = false) {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth || 400;
        cv.height = img.naturalHeight || 160;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        if (stripOuterBg && cv.width > 8 && cv.height > 8) {
          const imgData = ctx.getImageData(0, 0, cv.width, cv.height);
          const d = imgData.data;
          // Sample corner pixel as outer background colour
          const br = d[0], bg = d[1], bb = d[2];
          for (let i = 0; i < d.length; i += 4) {
            const dr = Math.abs(d[i] - br);
            const dg = Math.abs(d[i + 1] - bg);
            const db = Math.abs(d[i + 2] - bb);
            if (dr < 24 && dg < 24 && db < 24) d[i + 3] = 0;
          }
          ctx.putImageData(imgData, 0, 0);
        }
        resolve({ dataUrl: cv.toDataURL('image/png'), w: cv.width, h: cv.height });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function fmtDateLong(val) {
  if (!val) return '—';
  let ms = 0;
  if (typeof val === 'object') {
    if (val.seconds) ms = val.seconds * 1000;
    else if (typeof val.toDate === 'function') ms = val.toDate().getTime();
  } else {
    ms = Date.parse(val);
  }
  if (!ms || Number.isNaN(ms)) return String(val);
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function fmtLkrNum(n) {
  return Math.round(Number(n) || 0).toLocaleString('en-US');
}

function parseDeliverables(scope) {
  return String(scope || '')
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:\d+[\.\)]\s*|[-•*]\s*)/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^([^—:–-]{3,70}?)\s*(?:—|–|:|\s-\s)\s*(.+)$/);
      if (m) return { title: m[1].trim(), detail: m[2].trim() };
      return { title: line, detail: '' };
    });
}

function drawLetterhead(doc, logo, pageW, pageH) {
  const M = 42;
  const R = pageW - M;
  if (logo?.dataUrl) {
    const targetH = 44;
    const targetW = Math.min(150, (logo.w / Math.max(1, logo.h)) * targetH);
    doc.addImage(logo.dataUrl, 'PNG', M, 24, targetW, targetH);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...NAVY);
  doc.text(pdfSafe(QUOTATION_LETTERHEAD.companyName), R, 30, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  [
    QUOTATION_LETTERHEAD.addressLine1,
    QUOTATION_LETTERHEAD.addressLine2,
    QUOTATION_LETTERHEAD.phones,
    QUOTATION_LETTERHEAD.webLine,
    QUOTATION_LETTERHEAD.regNo,
  ].forEach((line, idx) => {
    doc.text(pdfSafe(line), R, 40 + idx * 9.5, { align: 'right' });
  });

  doc.setDrawColor(...BLUE);
  doc.setLineWidth(1.5);
  doc.line(M, 86, R, 86);

  // Footer
  const fy = pageH - 30;
  doc.setDrawColor(...BLUE);
  doc.setLineWidth(0.8);
  doc.line(M, fy - 10, R, fy - 10);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...NAVY);
  doc.text(pdfSafe(QUOTATION_LETTERHEAD.footerLine), pageW / 2, fy + 2, { align: 'center' });
}

function drawSectionHeading(doc, text, x, y, width) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...BLUE);
  doc.text(pdfSafe(text), x, y);
  doc.setDrawColor(...BLUE);
  doc.setLineWidth(0.75);
  doc.line(x, y + 4, x + width, y + 4);
  return y + 15;
}

function drawCompanySeal(doc, cx, cy) {
  doc.saveGraphicsState();
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(1.2);
  doc.circle(cx, cy, 24, 'S');
  doc.setLineWidth(0.5);
  doc.circle(cx, cy, 20, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.5);
  doc.setTextColor(...NAVY);
  doc.text('SMART (PVT) LTD', cx, cy - 10, { align: 'center' });
  doc.setFontSize(7);
  doc.text('SMART', cx, cy + 1, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(4.5);
  doc.text('PV 0027791', cx, cy + 7, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.2);
  doc.text('SRI LANKA', cx, cy + 14, { align: 'center' });
  doc.restoreGraphicsState();
}

export async function saveQuotationProposalPdf(q, bankInput) {
  if (!q) return;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const M = 42;
  const W = pageW - M * 2;
  const [logo, seal] = await Promise.all([
    loadLogoDataUrl('/logos/SMART_LOGO_LM_WTHOT_BG.png'),
    loadLogoDataUrl('/logos/smart-seal.png', true),
  ]);

  const bank = {
    ...DEFAULT_BANK_DETAILS,
    ...(bankInput && (bankInput.bankName || bankInput.accountNumber) ? bankInput : {}),
  };

  const clientDisplay = q.clientCompany || q.clientName || 'Client';
  const greetingName = q.clientCompany || q.clientName || 'Team';
  const items = Array.isArray(q.items) ? q.items : [];

  const totalSpecial = toInt(q.totalAmount) || items.reduce((s, i) => s + toInt(i.amount), 0);
  const standardTotal = items.reduce((s, i) => s + (toInt(i.standardAmount) || toInt(i.amount)), 0);
  const discountTotal = Math.max(0, standardTotal - totalSpecial) || toInt(q.discountAmount);
  const hasDiscount = discountTotal > 0 && standardTotal > totalSpecial;

  const advanceAmt = q.advanceAmount != null && q.advanceAmount !== ''
    ? Math.min(totalSpecial, toInt(q.advanceAmount))
    : Math.round(totalSpecial * (toInt(q.advancePct) || 50) / 100);
  const balanceAmt = Math.max(0, totalSpecial - advanceAmt);

  // ═════════════════════════ PAGE 1 ═════════════════════════
  drawLetterhead(doc, logo, pageW, pageH);
  let y = 114;

  // Title + Quotation metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(...NAVY);
  doc.text('QUOTATION', M, y);

  const metaX = pageW - M;
  const metaRows = [
    ['Quotation No.', q.quotationNo || 'DRAFT'],
    ['Date', fmtDateLong(q.createdAt || new Date())],
    ['Valid Until', q.validUntil ? fmtDateLong(q.validUntil) : '—'],
  ];
  metaRows.forEach(([lbl, val], idx) => {
    const my = y - 10 + idx * 12;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...DARK);
    doc.text(pdfSafe(val), metaX, my, { align: 'right' });
    const vw = doc.getTextWidth(pdfSafe(val));
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...NAVY);
    doc.text(pdfSafe(`${lbl} `), metaX - vw - 4, my, { align: 'right' });
  });

  const tagline = q.tagline || (q.service ? String(q.service).toUpperCase() : 'CORPORATE WEBSITE • ADMIN PANEL • DIGITAL PRESENCE');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...BLUE);
  doc.text(pdfSafe(tagline), M, y + 16);
  y += 28;

  // PREPARED FOR / PROJECT table
  const halfW = W * 0.43;
  const projW = W - halfW;
  doc.setFillColor(...NAVY);
  doc.rect(M, y, W, 18, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...WHITE);
  doc.text('PREPARED FOR', M + 8, y + 12);
  doc.text('PROJECT', M + halfW + 8, y + 12);
  y += 18;

  const clientLines = doc.splitTextToSize(pdfSafe(clientDisplay.toUpperCase()), halfW - 16);
  const attnLine = 'Attn: Management';
  const projLines = doc.splitTextToSize(pdfSafe(q.projectTitle || q.service || 'Website Development'), projW - 16);
  const boxH = Math.max(38, Math.max(clientLines.length * 11 + 18, projLines.length * 11 + 14));

  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.7);
  doc.rect(M, y, halfW, boxH, 'S');
  doc.rect(M + halfW, y, projW, boxH, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...DARK);
  doc.text(clientLines, M + 8, y + 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(pdfSafe(attnLine), M + 8, y + 15 + clientLines.length * 11 + 2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...DARK);
  doc.text(projLines, M + halfW + 8, y + boxH / 2 + 3 - ((projLines.length - 1) * 5));
  y += boxH + 16;

  // Greeting + intro
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...DARK);
  doc.text(pdfSafe(`Dear ${greetingName} Team,`), M, y);
  y += 13;
  const introText = q.description || `Thank you for considering SMART (PVT) LTD. We are pleased to offer a complete solution for ${greetingName}.`;
  const introLines = doc.splitTextToSize(pdfSafe(introText), W);
  doc.text(introLines, M, y);
  y += introLines.length * 11 + 14;

  // 01 | PROJECT SCOPE & DELIVERABLES
  const scopeItems = parseDeliverables(q.scope);
  if (scopeItems.length) {
    y = drawSectionHeading(doc, '01 | PROJECT SCOPE & DELIVERABLES', M, y, W);
    scopeItems.forEach((item, idx) => {
      if (y > pageH - 95) {
        doc.addPage();
        drawLetterhead(doc, logo, pageW, pageH);
        y = 108;
      }
      const numStr = String(idx + 1).padStart(2, '0');
      const titleLines = doc.splitTextToSize(pdfSafe(item.title), W - 36);
      const detailLines = item.detail ? doc.splitTextToSize(pdfSafe(item.detail), W - 36) : [];
      const rowH = titleLines.length * 10.5 + detailLines.length * 9.5 + 8;

      if (idx % 2 === 1) {
        doc.setFillColor(...TINT);
        doc.rect(M, y - 3, W, rowH, 'F');
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...BLUE);
      doc.text(numStr, M + 8, y + 7);

      doc.setTextColor(...DARK);
      doc.text(titleLines, M + 30, y + 7);
      if (detailLines.length) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(...MUTED);
        doc.text(detailLines, M + 30, y + 7 + titleLines.length * 10.5);
      }
      y += rowH;
    });
    y += 12;
  }

  // 02 | SEO DELIVERABLES – DETAILED ACTIVITIES (if present)
  const seoRows = Array.isArray(q.seoDeliverables) ? q.seoDeliverables.filter(r => r?.title || r?.detail) : [];
  if (seoRows.length) {
    if (y > pageH - 180) {
      doc.addPage();
      drawLetterhead(doc, logo, pageW, pageH);
      y = 108;
    }
    y = drawSectionHeading(doc, '02 | SEO DELIVERABLES - DETAILED ACTIVITIES', M, y, W);
    const col1W = W * 0.44;
    const col2W = W - col1W;
    const tableStartY = y;

    seoRows.forEach((row, idx) => {
      const tLines = doc.splitTextToSize(pdfSafe(row.title), col1W - 14);
      const dLines = doc.splitTextToSize(pdfSafe(row.detail), col2W - 14);
      const rh = Math.max(18, Math.max(tLines.length, dLines.length) * 9.8 + 6);
      if (idx % 2 === 1) {
        doc.setFillColor(...TINT);
        doc.rect(M, y, W, rh, 'F');
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(...NAVY);
      doc.text(tLines, M + 7, y + 10);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...DARK);
      doc.text(dLines, M + col1W + 7, y + 10);
      y += rh;
    });

    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.6);
    doc.rect(M, tableStartY, W, y - tableStartY, 'S');
    doc.line(M + col1W, tableStartY, M + col1W, y);
    y += 8;

    const seoNote = q.seoNote || 'SEO NOTE: This quotation covers initial SEO setup. Search ranking positions, traffic and Google indexing timing cannot be guaranteed because these are controlled by Google and other external factors.';
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.3);
    doc.setTextColor(...MUTED);
    const noteLines = doc.splitTextToSize(pdfSafe(seoNote), W);
    doc.text(noteLines, M, y + 4);
  }

  // ═════════════════════════ PAGE 2 ═════════════════════════
  doc.addPage();
  drawLetterhead(doc, logo, pageW, pageH);
  y = 108;

  y = drawSectionHeading(doc, '03 | PRICING & COMMERCIAL TERMS', M, y, W);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  doc.setTextColor(...DARK);
  const pricingIntro = hasDiscount
    ? `The standard project value is LKR ${fmtLkrNum(standardTotal)}. SMART (PVT) LTD is offering a special project discount of LKR ${fmtLkrNum(discountTotal)} on the quoted package.`
    : `Commercial breakdown for ${q.projectTitle || q.service || 'this quotation'}. All figures are in Sri Lankan Rupees (LKR).`;
  const pIntroLines = doc.splitTextToSize(pdfSafe(pricingIntro), W);
  doc.text(pIntroLines, M, y);
  y += pIntroLines.length * 10.5 + 8;

  // Pricing Table
  const descW = hasDiscount ? W * 0.54 : W * 0.74;
  const stdW = hasDiscount ? W * 0.23 : 0;
  const spcW = W - descW - stdW;

  doc.setFillColor(...NAVY);
  doc.rect(M, y, W, 20, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...WHITE);
  doc.text('Description', M + 8, y + 13);
  if (hasDiscount) {
    doc.text('Standard Price (LKR)', M + descW + stdW - 8, y + 13, { align: 'right' });
    doc.text('Special Price (LKR)', M + W - 8, y + 13, { align: 'right' });
  } else {
    doc.text('Amount (LKR)', M + W - 8, y + 13, { align: 'right' });
  }
  y += 20;

  items.forEach((item, idx) => {
    const labelLines = doc.splitTextToSize(pdfSafe(item.label || ''), descW - 14);
    const subLines = item.sub ? doc.splitTextToSize(pdfSafe(item.sub), descW - 14) : [];
    const rh = Math.max(22, labelLines.length * 10 + subLines.length * 9 + 10);
    if (idx % 2 === 1) {
      doc.setFillColor(...TINT);
      doc.rect(M, y, W, rh, 'F');
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...DARK);
    doc.text(labelLines, M + 8, y + 11);
    if (subLines.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(...MUTED);
      doc.text(subLines, M + 8, y + 11 + labelLines.length * 10);
    }

    const stdVal = toInt(item.standardAmount) || toInt(item.amount);
    const spcVal = toInt(item.amount);
    if (hasDiscount) {
      const stdText = fmtLkrNum(stdVal);
      const sx = M + descW + stdW - 8;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(...DARK);
      doc.text(stdText, sx, y + 13, { align: 'right' });
      if (stdVal > spcVal) {
        const tw = doc.getTextWidth(stdText);
        doc.setDrawColor(...DARK);
        doc.setLineWidth(0.6);
        doc.line(sx - tw - 1, y + 10.5, sx + 1, y + 10.5);
      }
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...DARK);
    doc.text(fmtLkrNum(spcVal), M + W - 8, y + 13, { align: 'right' });

    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.4);
    doc.line(M, y + rh, M + W, y + rh);
    y += rh;
  });

  // Summary rows
  const sumRows = hasDiscount
    ? [
        { label: 'TOTAL PROJECT VALUE', std: fmtLkrNum(standardTotal), spc: fmtLkrNum(totalSpecial), bold: true, tint: true },
        { label: 'Standard Project Value', spc: `LKR ${fmtLkrNum(standardTotal)}` },
        { label: 'Special SMART Project Discount', spc: `- LKR ${fmtLkrNum(discountTotal)}` },
        { label: 'FINAL QUOTATION AMOUNT', spc: `LKR ${fmtLkrNum(totalSpecial)}`, bold: true, tint: true, navy: true },
      ]
    : [
        { label: 'FINAL QUOTATION AMOUNT', spc: `LKR ${fmtLkrNum(totalSpecial)}`, bold: true, tint: true, navy: true },
      ];

  sumRows.forEach((sr) => {
    const rh = 20;
    if (sr.tint) {
      doc.setFillColor(235, 243, 251);
      doc.rect(M, y, W, rh, 'F');
    }
    doc.setFont('helvetica', sr.bold ? 'bold' : 'normal');
    doc.setFontSize(sr.bold ? 8.5 : 8.2);
    doc.setTextColor(...(sr.navy ? NAVY : DARK));
    doc.text(pdfSafe(sr.label), M + 8, y + 13);
    if (sr.std && hasDiscount) {
      doc.text(sr.std, M + descW + stdW - 8, y + 13, { align: 'right' });
    }
    doc.text(pdfSafe(sr.spc), M + W - 8, y + 13, { align: 'right' });
    doc.setDrawColor(...LINE);
    doc.line(M, y + rh, M + W, y + rh);
    y += rh;
  });

  y += 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...NAVY);
  doc.text('Amount in words: ', M, y);
  const aw = doc.getTextWidth('Amount in words: ');
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...DARK);
  doc.text(pdfSafe(numberToWordsLKR(totalSpecial)), M + aw, y);
  y += 26;

  // 04 | PAYMENT SCHEDULE
  y = drawSectionHeading(doc, '04 | PAYMENT SCHEDULE', M, y, W);
  const schedRows = [
    ['Advance Payment - Payable upon confirmation', `LKR ${fmtLkrNum(advanceAmt)}`],
    ['Balance Payment - Payable upon completion, before final handover/launch', `LKR ${fmtLkrNum(balanceAmt)}`],
  ];
  schedRows.forEach(([lbl, val], idx) => {
    const rh = 21;
    if (idx % 2 === 0) {
      doc.setFillColor(...TINT);
      doc.rect(M, y, W, rh, 'F');
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...DARK);
    doc.text(pdfSafe(lbl), M + 8, y + 14);
    doc.setTextColor(...NAVY);
    doc.text(pdfSafe(val), M + W - 8, y + 14, { align: 'right' });
    doc.setDrawColor(...LINE);
    doc.line(M, y + rh, M + W, y + rh);
    y += rh;
  });

  y += 22;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(...NAVY);
  doc.text('Bank Details for Payment', M, y);
  y += 8;

  const bankRows = [
    ['Bank Name', bank.bankName || DEFAULT_BANK_DETAILS.bankName],
    ['Branch', bank.branch || DEFAULT_BANK_DETAILS.branch],
    ['Account No.', bank.accountNumber || DEFAULT_BANK_DETAILS.accountNumber],
    ['Account Name', bank.accountName || DEFAULT_BANK_DETAILS.accountName],
  ].filter(([, v]) => String(v || '').trim());

  const bStartY = y;
  bankRows.forEach(([lbl, val], idx) => {
    const rh = 20;
    if (idx % 2 === 0) {
      doc.setFillColor(...TINT);
      doc.rect(M, y, W, rh, 'F');
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...DARK);
    doc.text(pdfSafe(lbl), M + 8, y + 13);
    doc.setTextColor(...BLUE);
    doc.text(pdfSafe(val), M + W - 8, y + 13, { align: 'right' });
    doc.setDrawColor(...LINE);
    doc.line(M, y + rh, M + W, y + rh);
    y += rh;
  });
  doc.setDrawColor(...LINE);
  doc.rect(M, bStartY, W, y - bStartY, 'S');

  // ═════════════════════════ PAGE 3 ═════════════════════════
  doc.addPage();
  drawLetterhead(doc, logo, pageW, pageH);
  y = 108;

  y = drawSectionHeading(doc, '05 | SERVICE PERIOD, RENEWAL & CONDITIONS', M, y, W);
  const condLines = String(q.terms || q.paymentTerms || '')
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:\d+[\.\)]\s*|[-•*]\s*)/, '').trim())
    .filter(Boolean);

  condLines.forEach((line, idx) => {
    const wrapped = doc.splitTextToSize(pdfSafe(line), W - 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(...DARK);
    doc.text(`${idx + 1}.`, M + 2, y);
    doc.text(wrapped, M + 16, y);
    y += wrapped.length * 11 + 6;
  });

  y += 14;
  y = drawSectionHeading(doc, '06 | QUOTATION ACCEPTANCE', M, y, W);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  doc.setTextColor(...DARK);
  const accText = 'To proceed, please sign below and arrange the advance payment. A separate Software Development & Service Agreement will define project responsibilities, deliverable acceptance, ownership, access, maintenance boundaries, confidentiality and termination terms.';
  const accLines = doc.splitTextToSize(pdfSafe(accText), W);
  doc.text(accLines, M, y);
  y += accLines.length * 11 + 12;

  // Signature box
  const sigBoxH = 88;
  const sigHalf = W / 2;
  doc.setFillColor(246, 249, 253);
  doc.rect(M, y, sigHalf, sigBoxH, 'FD');
  doc.setDrawColor(...LINE);
  doc.rect(M + sigHalf, y, sigHalf, sigBoxH, 'S');

  // Left: SMART (PVT) LTD
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY);
  doc.text(pdfSafe(`FOR ${QUOTATION_LETTERHEAD.companyName}`), M + 10, y + 16);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...DARK);
  doc.text(pdfSafe(QUOTATION_LETTERHEAD.signatoryName), M + 10, y + 38);
  doc.setFont('helvetica', 'normal');
  doc.text(pdfSafe(QUOTATION_LETTERHEAD.signatoryTitle), M + 10, y + 50);
  doc.text('Signature: __________________', M + 10, y + 66);

  if (seal?.dataUrl) {
    const sealH = 66;
    const sealW = (seal.w / Math.max(1, seal.h)) * sealH;
    doc.addImage(seal.dataUrl, 'PNG', M + sigHalf - sealW - 14, y + (sigBoxH - sealH) / 2, sealW, sealH);
  } else {
    drawCompanySeal(doc, M + sigHalf - 46, y + 48);
  }

  // Right: Client Acceptance
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY);
  doc.text(pdfSafe(`ACCEPTED FOR ${clientDisplay.toUpperCase()}`), M + sigHalf + 10, y + 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...DARK);
  if (q.clientSignatureDataUrl) {
    const cName = q.clientSignedBy || q.clientName || clientDisplay;
    const cTitle = q.clientSignedTitle || 'Authorized Signatory';
    const cDate = fmtDateLong(q.clientSignedAt || q.acceptedAt || new Date());
    doc.text(pdfSafe(`Name: ${cName}`), M + sigHalf + 10, y + 32);
    doc.text(pdfSafe(`Title: ${cTitle}`), M + sigHalf + 10, y + 44);
    doc.text(pdfSafe(`Date: ${cDate}`), M + sigHalf + 10, y + 56);
    doc.text('Signature:', M + sigHalf + 10, y + 72);
    try {
      doc.addImage(q.clientSignatureDataUrl, 'PNG', M + sigHalf + 56, y + 58, 108, 25);
    } catch {
      doc.text('Digitally Signed', M + sigHalf + 58, y + 72);
    }
  } else {
    ['Name: __________________________', 'Title: ___________________________', 'Date: ___________________________', 'Signature: _______________________']
      .forEach((line, i) => {
        doc.text(line, M + sigHalf + 10, y + 36 + i * 13);
      });
  }

  const fileNo = String(q.quotationNo || 'Quotation').replace(/[^\w.-]+/g, '-');
  doc.save(`${fileNo}-Proposal.pdf`);
}
