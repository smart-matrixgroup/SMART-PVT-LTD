// ─────────────────────────────────────────────────────────────────
//  Phase 3 D — Staff Daily Routine Work Reports (Admin Monitor).
//  Admins can view, search, filter, EDIT, DELETE, and PRINT staff
//  daily work reports matching the standard SMART Pvt Ltd sheet layout.
// ─────────────────────────────────────────────────────────────────
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  collection, onSnapshot, doc, addDoc, updateDoc, deleteDoc, serverTimestamp
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  ERPPanel, ERPPanelHeader, ERPBtn, ERPModal, ERPEmpty, ERPAvatar, C
} from '../components/ERPui';
import {
  toMs, todayKey, calculateTaskDuration, calculateAttendanceHours, getDayName,
  sameStaffName, findStaffBySheetName, sheetDate, to24h, buildImportEntries
} from '../../staff/staffUtils';
import { downloadWorkLogSheet } from '../../staff/workLogTemplate';
import {
  downloadPerformanceReport, downloadReportTemplate, prettyDate
} from '../../staff/performanceReport';
import { saveWorkReportPdf } from '../../staff/workReportPdf';
import { saveWorkReportPdfA4 } from '../utils/workReportPdfA4';
import { saveWorkReportPdfMobile } from '../utils/workReportPdfMobile';
import { formatAdminName } from '../utils/adminDisplay';
import { saveDailyReportPdf } from '../utils/dailyReportPdf';
import { normalizeOfficialStaff, matchesStaffFilter, CANONICAL_STAFF_DEFINITIONS } from '../../staff/canonicalStaff.js';
import {
  periodLabelOf, weekBounds, summariseWeekRuns, runStatusOf,
  describeMailRun, mailRunProblem, fetchWeekRuns, emailWeekNow,
} from '../weeklyReportMails';
import { ref as storageRef, getBytes, deleteObject } from 'firebase/storage';
import { storage } from '../../config/firebase';
import {
  AlertTriangle, ClipboardList, Clock, Coffee, Check, Hourglass,
  Pencil, Trash2, Calendar, User, Search, Filter, RefreshCw, Printer,
  FileText, Building, Plus, X, Download, Upload, ChevronLeft, ChevronRight, Send, CheckCircle2,
  FileSpreadsheet, Mail, Inbox
} from 'lucide-react';

const AVATAR_COLORS = ['#0066FF', '#8B5CF6', '#18C77A', '#F5B942', '#F05A67', '#00D9FF'];
const WORK_MODES = ['On-Site / Office', 'Remote / WFH', 'Hybrid'];
const TASK_STATUSES = ['Completed', 'In Progress', 'Pending', 'On Hold'];

// ── Week + CSV helpers (Weekly Report view & Excel import) ──────────────
const pad2 = n => String(n).padStart(2, '0');
const isoAdd = (dStr, n) => {
  const [y, m, d] = dStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
};
const mondayOf = dStr => {
  const [y, m, d] = dStr.split('-').map(Number);
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; // Monday = 0
  return isoAdd(dStr, -dow);
};
const fmtShort = dStr => {
  const [y, m, d] = dStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
// Quoted-CSV parser (Excel / Google-Sheets "save as CSV" compatible).
// `delim` is ',' for CSV / '\t' for cells copied straight out of Sheets.
const parseCsv = (text, delim = ',') => {
  const rows = []; let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += ch;
    }
    else if (ch === '"') inQ = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    }
    else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
};

// Cells copied directly out of Google Sheets arrive tab-separated; a saved
// CSV arrives comma-separated. Pick whichever the first line uses more of.
const parseDelimited = text => {
  const first = String(text || '').split(/\r?\n/).find(l => l.trim()) || '';
  const tabs = (first.match(/\t/g) || []).length;
  const commas = (first.match(/,/g) || []).length;
  return parseCsv(text, tabs > commas ? '\t' : ',');
};

// https://docs.google.com/spreadsheets/d/<ID>/edit#gid=<GID> → id + gid
const sheetIdFromUrl = u => (String(u || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/) || [])[1] || '';
const sheetGidFromUrl = u => (String(u || '').match(/[?#&]gid=(\d+)/) || [])[1] || '0';
// Reverse of the export format ("08:30-11:00: desc [Status] | …"), the date
// and time readers, and the staff name matcher all live in staffUtils so the
// QA suite can test them without a browser.

// Report columns live in staff/performanceReport.js (REPORT_COLUMNS) — the
// same list is used for the .xlsx export, the import template and the CSV.

// ── Month helpers (Monthly Report view) ─────────────────────────────────
const addMonths = (dStr, n) => {
  const [y, m] = dStr.split('-').map(Number);
  const dt = new Date(y, m - 1 + n, 1);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-01`;
};
const endOfMonth = dStr => {
  const [y, m] = dStr.split('-').map(Number);
  const dt = new Date(y, m, 0);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
};
const monthLabel = dStr => {
  const [y, m] = dStr.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};

// ── Tolerant parser for the "DAILY WORK LOG" sheet style CSV ────────────
// (one profile block + one block per day: the format staff/sir already use)
const normTxt = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// "Thisha" / "Thishalini", "Lukshi" / "Luksikka" are the same person — the
// shared matcher handles short forms, surnames and spelling drift.
const nameMatches = (a, b) => sameStaffName(a, b);
// "2h 00m" / "8h 30m" → "2.0 hrs" ; "1:30" (already hrs) → kept
const normHours = v => {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d+)\s*h(?:ours?)?\s*(\d+)?\s*m?/i);
  if (m) return `${(parseInt(m[1], 10) + (m[2] ? parseInt(m[2], 10) / 60 : 0)).toFixed(1)} hrs`;
  return s;
};
const labelValue = (row, label) => {
  const idx = row.findIndex(c => normTxt(c) === normTxt(label));
  if (idx < 0) return '';
  const v = String(row[idx + 1] ?? '').trim();   // value always in the adjacent cell
  return /[:]\s*$/.test(v) ? '' : v;             // next cell is another "LABEL :" → no value
};
const parseSheetBlocks = rows => {
  const out = [];
  let cur = null, mode = null, timeCols = null, taskCols = null;
  const profile = { name: '', position: '', location: '' };
  const flush = () => {
    // keep a block only if that day actually has content (tasks / attendance / remarks),
    // so blank pre-dated day blocks in the template are ignored on import
    if (cur && cur.date && (cur.tasks.length || cur.arrival || cur.departure || cur.remarks)) {
      // day blocks may leave NAME/POSITION/LOCATION blank → inherit from Staff Profile
      ['name', 'position', 'location'].forEach(k => { if (!cur[k] && profile[k]) cur[k] = profile[k]; });
      out.push(cur);
    }
    cur = null; mode = null;
  };
  for (const row of rows) {
    const joined = row.join(' ').toUpperCase();
    if (joined.includes('DAILY WORK REPORT')) {
      flush();
      cur = { name: '', position: '', location: '', date: '', day: '', workMode: '', arrival: '', lunchStart: '', lunchEnd: '', lunchDuration: '', departure: '', totalWorkHours: '', tasks: [], remarks: '' };
      continue;
    }
    if (!cur) {
      // pre-block area = the Staff Profile box → remember name/position/location once
      const nv = labelValue(row, 'NAME');         if (nv && !profile.name)     profile.name = nv;
      const pv = labelValue(row, 'POSITION');     if (pv && !profile.position) profile.position = pv;
      const lv = labelValue(row, 'JOB LOCATION') || labelValue(row, 'LOCATION');
      if (lv && !profile.location) profile.location = lv;
      continue;
    }
    if (normTxt(row[0]).startsWith('remarks')) { const v = labelValue(row, 'REMARKS'); if (v) cur.remarks = v; mode = null; continue; }

    // 1. Time-of-day header bar (ARRIVAL / LUNCH START / ...)
    if (row.some(c => normTxt(c) === 'arrival')) {
      timeCols = {};
      row.forEach((c, i) => { const k = normTxt(c); if (k) timeCols[k] = i; });
      mode = 'time'; continue;
    }
    // 2. Task table header row
    if (row.some(c => normTxt(c) === 'workdescription')) {
      taskCols = {};
      row.forEach((c, i) => { const k = normTxt(c); if (k) taskCols[k] = i; });
      mode = 'tasks'; continue;
    }
    const at = (cols, key) => (cols && cols[key] != null && row[cols[key]] != null) ? String(row[cols[key]]).trim() : '';

    if (mode === 'time') {
      cur.arrival = to24h(at(timeCols, 'arrival')) || cur.arrival;
      cur.lunchStart = to24h(at(timeCols, 'lunchstart')) || cur.lunchStart;
      cur.lunchEnd = to24h(at(timeCols, 'lunchend')) || cur.lunchEnd;
      cur.lunchDuration = normHours(at(timeCols, 'lunchduration')) || cur.lunchDuration;
      cur.departure = to24h(at(timeCols, 'departure')) || cur.departure;
      cur.totalWorkHours = normHours(at(timeCols, 'totalworkhrs')) || cur.totalWorkHours;
      mode = null; continue;
    }
    if (mode === 'tasks') {
      const desc = at(taskCols, 'workdescription');
      const start = to24h(at(taskCols, 'start'));
      const end = to24h(at(taskCols, 'end'));
      if (!desc && !start) continue;   // blank task row (up to ~6 per day) → just skip it
      if (desc) {
        cur.tasks.push({
          no: cur.tasks.length + 1,
          start, end,
          hours: normHours(at(taskCols, 'hours')) || (start && end ? calculateTaskDuration(start, end) : '—'),
          description: desc,
          status: at(taskCols, 'status') || 'Completed',
        });
      }
      continue;
    }
    // 3. Meta rows inside the block (NAME / POSITION / LOCATION / DATE / DAY / WORK MODE)
    const nv = labelValue(row, 'NAME');       if (nv && !cur.name)     cur.name = nv;
    const pv = labelValue(row, 'POSITION');   if (pv && !cur.position) cur.position = pv;
    const lv = labelValue(row, 'LOCATION');   if (lv && !cur.location) cur.location = lv;
    const dv = labelValue(row, 'DATE');       if (dv && !cur.date)     cur.date = sheetDate(dv) || '';
    const dyv = labelValue(row, 'DAY');       if (dyv && !cur.day)     cur.day = dyv;
    const wv = labelValue(row, 'WORK MODE');  if (wv && !cur.workMode) cur.workMode = wv;
  }
  flush();
  return out;
};

// ── Read an .xlsx worksheet into the same 2-D string rows as parseCsv ──
const cellText = cell => {
  const v = cell && cell.value;
  if (v == null) return '';
  if (v instanceof Date) return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map(t => t.text).join('');
    if (v.text != null) return String(v.text);
    if (v.result != null) return String(v.result);
    if (v.hyperlink) return String(v.text || v.hyperlink);
    return '';
  }
  return String(v);
};
const xlsxToRows = ws => {
  const rows = [];
  if (!ws) return rows;
  ws.eachRow({ includeEmpty: false }, row => {
    const arr = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => { arr[col - 1] = cellText(cell); });
    for (let i = 0; i < arr.length; i++) if (arr[i] == null) arr[i] = '';
    rows.push(arr);
  });
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
};

const DEV_UPDATES = [];

// Demo roster for the offline dev session so “Send Today's Auto Sheet” and
// the staff picker can be exercised without the live backend.
const DEV_STAFF = [
  { id: 'dev-staff-001', authUid: 'dev-staff-001', name: 'Ashan Perera', role: 'Software Associate', location: 'SMART Trincomalee', status: 'active' },
  { id: 'dev-staff-002', authUid: 'dev-staff-002', name: 'Kavitha Raj', role: 'UI/UX Designer', location: 'SMART Trincomalee', status: 'active' },
];

export default function ERPStaffUpdates() {
  const { isFirebaseConfigured, isDevSession, currentUser } = useAuth();
  const live = isFirebaseConfigured && !isDevSession;

  const [updates,   setUpdates]   = useState([]);
  const [staff,     setStaff]     = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Filters
  const [dateF,   setDateF]   = useState('');
  // From / To — one period filter for the whole Daily Reports list, so the
  // full report (Excel / PDF) can cover any span, not only a week or a month.
  const [fromF,   setFromF]   = useState('');
  const [toF,     setToF]     = useState('');
  const [staffF,  setStaffF]  = useState('All');
  const [statusF, setStatusF] = useState('All');
  const [search,  setSearch]  = useState('');

  // Today / Weekly / Monthly view + Excel import
  const [viewMode,   setViewMode]   = useState('daily');           // 'daily' | 'range'
  const [rangeMode,  setRangeMode]  = useState('week');            // 'day' | 'week' | 'month'
  const [weekStart,  setWeekStart]  = useState(() => mondayOf(todayKey()));
  const [monthStart, setMonthStart] = useState(() => `${todayKey().slice(0, 7)}-01`);
  const [importing,  setImporting]  = useState(false);
  const [exporting,  setExporting]  = useState(false);
  const [pdfMenu,    setPdfMenu]    = useState(null);   // null | 'main' | 'range'
  const [importMsg,  setImportMsg]  = useState(null);
  const fileRef = useRef(null);

  // Google Sheet import (link → auto read, or copy/paste the cells)
  const [sheetOpen,  setSheetOpen]  = useState(false);
  const [sheetUrl,   setSheetUrl]   = useState('');
  const [sheetPaste, setSheetPaste] = useState('');
  const [sheetBusy,  setSheetBusy]  = useState(false);
  const [sheetMsg,   setSheetMsg]   = useState(null);
  // Import one person at a time ('All' = every row in the pasted sheet)
  const [sheetStaff, setSheetStaff] = useState('All');

  // Sent work-sheet requests (admin → staff → back)
  const [requests,   setRequests]   = useState([]);
  const [sendingReq, setSendingReq] = useState(false);
  const [reqMsg,     setReqMsg]     = useState(null);
  const [openMarksId, setOpenMarksId] = useState(null);   // request whose marks are expanded

  // Pick which staff the weekly/monthly sheet goes to (instead of always all)
  const [pickerOpen,       setPickerOpen]       = useState(false);
  const [selectedStaffIds, setSelectedStaffIds] = useState(() => new Set());

  // Edit Modal State
  const [editingLog, setEditingLog] = useState(null);
  const [editForm,   setEditForm]   = useState({
    name: '',
    position: '',
    location: '',
    date: '',
    workMode: 'On-Site / Office',
    arrival: '08:30',
    lunchStart: '13:00',
    lunchEnd: '14:00',
    departure: '17:30',
    tasks: [],
    remarks: '',
    planTomorrow: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError,  setEditError]  = useState('');

  useEffect(() => {
    if (!live) {
      setUpdates(DEV_UPDATES);
      setStaff(normalizeOfficialStaff([]));
      setLoading(false);
      return;
    }

    const unsubs = [
      onSnapshot(
        collection(db, 'dailyUpdates'),
        snap => {
          setUpdates(snap.docs.map(d => ({ id: d.id, ...d.data() })));
          setLoading(false);
        },
        err => {
          console.error(err);
          setLoadError(`Daily updates — ${err.message}`);
          setLoading(false);
        }
      ),
      onSnapshot(
        collection(db, 'staff'),
        snap => setStaff(normalizeOfficialStaff(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(s => !s.deleted))),
        err => console.error(err)
      ),
      onSnapshot(
        collection(db, 'reportRequests'),
        snap => setRequests(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
        err => console.error(err)
      ),
    ];
    return () => unsubs.forEach(u => u());
  }, [live]);

  // Open Edit Modal
  const handleOpenEdit = (log) => {
    setEditingLog(log);
    setEditForm({
      name: log.name || log.staffName || '',
      position: log.position || 'Software Associate',
      location: log.location || 'SMART Trincomalee',
      date: log.date || todayKey(),
      workMode: log.workMode || 'On-Site / Office',
      arrival: log.arrival || log.startTime || '08:30',
      lunchStart: log.lunchStart || '13:00',
      lunchEnd: log.lunchEnd || '14:00',
      departure: log.departure || log.endTime || '17:30',
      startingWorkSummary: log.startingWorkSummary || '',
      audioNote: log.audioNote || '',
      audioNoteDuration: log.audioNoteDuration || '',
      tasks: log.tasks && log.tasks.length > 0 ? log.tasks : [
        { no: 1, start: '09:00', end: '11:00', hours: '2.0 hrs', description: log.workDescription || '', status: log.status || 'Completed' }
      ],
      remarks: log.remarks || log.notes || '',
      planTomorrow: log.planTomorrow || '',
    });
    setEditError('');
  };

  const handleEditTaskChange = (index, field, value) => {
    setEditForm(prev => {
      const updated = [...prev.tasks];
      const row = { ...updated[index], [field]: value };
      if (field === 'start' || field === 'end') {
        row.hours = calculateTaskDuration(row.start, row.end);
      }
      updated[index] = row;
      return { ...prev, tasks: updated };
    });
  };

  const handleAddEditTaskRow = () => {
    setEditForm(prev => {
      const nextNo = prev.tasks.length + 1;
      const last = prev.tasks[prev.tasks.length - 1];
      const start = last ? last.end : '09:00';
      return {
        ...prev,
        tasks: [
          ...prev.tasks,
          { no: nextNo, start, end: '18:00', hours: calculateTaskDuration(start, '18:00'), description: '', status: 'Completed' }
        ]
      };
    });
  };

  const handleRemoveEditTaskRow = (index) => {
    setEditForm(prev => ({
      ...prev,
      tasks: prev.tasks.filter((_, i) => i !== index).map((r, i) => ({ ...r, no: i + 1 }))
    }));
  };

  // Save Edit (Admin)
  const handleSaveEdit = async () => {
    if (!editingLog) return;
    if (!editForm.date) {
      setEditError('Date is required.');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    try {
      const { lunchDuration, totalWorkHours } = calculateAttendanceHours(
        editForm.arrival, editForm.lunchStart, editForm.lunchEnd, editForm.departure
      );
      const cleanTasks = editForm.tasks.filter(t => t.description.trim().length > 0);
      const day = getDayName(editForm.date);

      const payload = {
        name: editForm.name,
        position: editForm.position,
        location: editForm.location,
        date: editForm.date,
        day,
        workMode: editForm.workMode,
        arrival: editForm.arrival,
        lunchStart: editForm.lunchStart,
        lunchEnd: editForm.lunchEnd,
        lunchDuration,
        departure: editForm.departure,
        totalWorkHours,
        startingWorkSummary: (editForm.startingWorkSummary || '').trim(),
        audioNote: editForm.audioNote || '',
        audioNoteDuration: editForm.audioNoteDuration || '',
        tasks: cleanTasks,
        remarks: editForm.remarks.trim(),
        planTomorrow: (editForm.planTomorrow || '').trim(),
        workDescription: cleanTasks.map(t => `${t.start}-${t.end}: ${t.description}`).join(' | '),
        items: cleanTasks.map(t => t.description),
        status: cleanTasks.every(t => t.status === 'Completed') ? 'Completed' : 'Pending',
        updatedAt: serverTimestamp(),
      };

      if (!live) {
        setUpdates(prev => prev.map(u => u.id === editingLog.id ? { ...u, ...payload, updatedAt: Date.now() } : u));
      } else {
        await updateDoc(doc(db, 'dailyUpdates', editingLog.id), payload);
      }

      setEditingLog(null);
    } catch (err) {
      console.error(err);
      setEditError(err.message || 'Failed to update daily work report.');
    } finally {
      setSavingEdit(false);
    }
  };

  // Delete Log (Admin)
  const handleDeleteLog = async (logId, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm('Are you sure you want to permanently delete this daily work report from the database?')) {
      return;
    }
    try {
      if (!live) {
        setUpdates(prev => prev.filter(u => u.id !== logId));
      } else {
        await deleteDoc(doc(db, 'dailyUpdates', logId));
      }
    } catch (err) {
      console.error(err);
      alert('Failed to delete report: ' + (err.message || err));
    }
  };

  // One staff day as a real PDF — the same document the staff portal saves.
  const handleSheetPdf = (u) => {
    try {
      saveDailyReportPdf({ ...u, day: u.day || getDayName(u.date) }, { generatedBy: adminName });
    } catch (err) {
      console.error(err);
      setImportMsg({ kind: "err", text: `PDF export failed - ${err.message || err}` });
    }
  };

  // Filtered List
  const filtered = updates
    .filter(u => (dateF ? u.date === dateF : true))
    .filter(u => (fromF ? String(u.date) >= fromF : true))
    .filter(u => (toF ? String(u.date) <= toF : true))
    .filter(u => {
      if (staffF === 'All') return true;
      // First try matchesStaffFilter (uses canonical aliases + fuzzy name)
      if (matchesStaffFilter(u, staffF, staff)) return true;
      // Fallback: direct name / staffId comparison (plain string submitted by older portal versions)
      return u.staffId === staffF || u.name === staffF || u.staffName === staffF;
    })
    .filter(u => (statusF === 'All' ? true : (u.status || 'Completed') === statusF))
    .filter(u => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        (u.name || u.staffName || '').toLowerCase().includes(q) ||
        (u.workDescription || '').toLowerCase().includes(q) ||
        (u.remarks || u.notes || '').toLowerCase().includes(q) ||
        (u.tasks || []).some(t => (t.description || '').toLowerCase().includes(q))
      );
    })
    .sort((a, b) => toMs(b.submittedAt || b.createdAt) - toMs(a.submittedAt || a.createdAt) || String(b.date).localeCompare(String(a.date)));

  const todayCount = updates.filter(u => u.date === todayKey()).length;
  const completedCount = updates.filter(u => (u.status || 'Completed') === 'Completed').length;
  const pendingCount = updates.filter(u => u.status === 'Pending').length;

  // Span of everything the ERP holds — the "Full period" shortcut uses it.
  const allDates = updates.map(u => String(u.date || '')).filter(d => d.length === 10).sort();
  const fullFrom = allDates[0] || '';
  const fullTo   = allDates[allDates.length - 1] || '';
  const applyFullPeriod = () => { setDateF(''); setFromF(fullFrom); setToF(fullTo); };

  // ── Range aggregation (Today, Weekly Mon–Sun, or Monthly) ──
  const rangeStart = rangeMode === 'day' ? todayKey() : rangeMode === 'week' ? weekStart : monthStart;
  const rangeEnd = rangeMode === 'day' ? todayKey() : rangeMode === 'week' ? isoAdd(weekStart, 6) : endOfMonth(monthStart);
  // Helper: resolve the canonical name for any update record
  const canonicalNameOf = (u) => {
    const rawName = u.name || u.staffName || '';
    const rawId   = u.staffId || u.authUid || '';
    const canon = CANONICAL_STAFF_DEFINITIONS.find(c =>
      c.aliases.some(a =>
        rawName.toLowerCase() === a ||
        rawName.toLowerCase().includes(a) ||
        a.includes(rawName.toLowerCase())
      ) || rawId === c.canonicalId || rawId === c.staffId
    );
    return canon ? canon.name : (rawName || 'Staff');
  };
  const rangeReports = updates
    .filter(u => u.date >= rangeStart && u.date <= rangeEnd)
    .sort((a, b) => canonicalNameOf(a).localeCompare(canonicalNameOf(b)) || String(a.date).localeCompare(String(b.date)));
  const rangeGroups = {};
  rangeReports.forEach(u => {
    const k = canonicalNameOf(u);
    (rangeGroups[k] = rangeGroups[k] || []).push(u);
  });
  const rangeStaff = Object.entries(rangeGroups);
  const rangeLabel = rangeMode === 'day'
    ? `${fmtShort(todayKey())}, ${todayKey().slice(0, 4)} · ${getDayName(todayKey())}`
    : rangeMode === 'week'
      ? `${fmtShort(rangeStart)} – ${fmtShort(rangeEnd)}, ${rangeEnd.slice(0, 4)}`
      : monthLabel(monthStart);
  const rangeTitle = rangeMode === 'day' ? 'Daily' : rangeMode === 'week' ? 'Weekly' : 'Monthly';
  const rangeUnit  = rangeMode === 'day' ? 'day' : rangeMode;
  const rangeAdj   = rangeMode === 'day' ? 'daily' : rangeMode === 'week' ? 'weekly' : 'monthly';

  // Sent work-sheet requests (newest first) + status colour
  const sortedRequests = [...requests].sort((a, b) => toMs(b.requestedAt || b.createdAt) - toMs(a.requestedAt || a.createdAt));
  const reqStatusColor = s => s === 'Returned' ? C.blue : s === 'Approved' ? C.green : C.amber;

  // ── Report export ────────────────────────────────────────────────────
  // The report the owner actually opens: a formatted .xlsx — one column per
  // field, wrapped task lines, grouped per staff member, dates in order.
  const adminName = formatAdminName(currentUser);
  const generatedOn = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const dailyLabel = [
    dateF ? prettyDate(dateF)
      : (fromF || toF) ? `${prettyDate(fromF || fullFrom)} → ${prettyDate(toF || fullTo)}`
      : 'All dates',
    staffF !== 'All' ? staffF : null,
    statusF !== 'All' ? statusF : null,
    search.trim() ? `“${search.trim()}”` : null,
  ].filter(Boolean).join('  ·  ');
  const exportExcel = async () => {
    if (!filtered.length) return;
    setExporting(true);
    try {
      await downloadPerformanceReport(filtered, {
        staffRecords: staff,
        title: 'SMART PVT LTD · STAFF PERFORMANCE WORK REPORT',
        rangeLabel: dailyLabel,
        generatedBy: adminName,
        generatedOn,
        filename: `STAFF-PERFORMANCE-REPORT-${todayKey()}.xlsx`,
      });
    } catch (err) {
      console.error(err);
      setImportMsg({ kind: 'err', text: `Export failed — ${err.message || err}` });
    } finally { setExporting(false); }
  };
  const exportRange = async () => {
    if (!rangeReports.length) return;
    setExporting(true);
    try {
      await downloadPerformanceReport(rangeReports, {
        staffRecords: staff,
        title: `SMART PVT LTD · ${rangeTitle.toUpperCase()} WORK REPORT`,
        rangeLabel,
        generatedBy: adminName,
        generatedOn,
        filename: `STAFF-${rangeMode === 'day' ? 'DAILY' : rangeMode === 'week' ? 'WEEKLY' : 'MONTHLY'}-REPORT-${rangeStart}.xlsx`,
      });
    } catch (err) {
      console.error(err);
      setImportMsg({ kind: 'err', text: `Export failed — ${err.message || err}` });
    } finally { setExporting(false); }
  };

  const exportPdf = (format = 'a4') => {
    if (!filtered.length) return;
    try {
      const opts = {
        staffRecords: staff,
        kind: 'STAFF WORK REPORT',
        period: dailyLabel,
        generatedBy: adminName,
        fileName: `STAFF-WORK-REPORT-${format === 'mobile' ? 'MOBILE' : 'A4'}-${todayKey()}.pdf`,
      };
      if (format === 'mobile') {
        // Also pass legacy-compatible fields
        saveWorkReportPdfMobile(filtered, opts);
      } else {
        saveWorkReportPdfA4(filtered, opts);
      }
    } catch (err) {
      console.error(err);
      setImportMsg({ kind: 'err', text: `PDF export failed — ${err.message || err}` });
    }
  };
  const exportRangePdf = (format = 'a4') => {
    if (!rangeReports.length) return;
    try {
      const opts = {
        staffRecords: staff,
        kind: `${rangeTitle.toUpperCase()} WORK REPORT`,
        period: rangeLabel,
        generatedBy: adminName,
        fileName: `STAFF-${rangeAdj.toUpperCase()}-REPORT-${format === 'mobile' ? 'MOBILE' : 'A4'}-${rangeStart}.pdf`,
      };
      if (format === 'mobile') {
        saveWorkReportPdfMobile(rangeReports, opts);
      } else {
        saveWorkReportPdfA4(rangeReports, opts);
      }
    } catch (err) {
      console.error(err);
      setImportMsg({ kind: 'err', text: `PDF export failed — ${err.message || err}` });
    }
  };

  // ── Import template A — flat one-row-per-day workbook (.xlsx), same
  //    columns as the exported report, so a filled sheet imports straight in.
  const downloadTemplate = () =>
    downloadReportTemplate().catch(err => {
      console.error(err);
      setImportMsg({ kind: 'err', text: `Template failed — ${err.message || err}` });
    });

  // ── Import template B — the "IT TEAM DAILY WORK LOG" sheet style, as a
  //    real .xlsx workbook (coloured banners, merged title, borders,
  //    column widths and STATUS dropdown — matches sir's Google Sheet).
  //    If `forStaff` is passed, name/position/location are pre-filled.
  //    The workbook itself is built by the shared workLogTemplate module so
  //    the Staff Portal renders the identical sheet from a sent request.
  // ──
  const downloadSheetTemplate = (forStaff) => downloadWorkLogSheet(forStaff || {}, {
    period: rangeMode,
    rangeStart: rangeMode === 'day' ? todayKey() : rangeMode === 'week' ? weekStart : monthStart,
  });

  // ── Core import routine — shared by file upload AND returned sheets ──
  //    Accepts BOTH formats:
  //      A) flat one-row-per-day template (NAME, DATE, WORK / DESCRIPTION…)
  //      B) the "IT TEAM DAILY WORK LOG" multi-block sheet (one block per day)
  //    Each imported day is routed to the matching staff member (name → authUid).
  //    opts.onlyStaff = a single staff member id/name, so the four people in
  //    the Google Sheet can be imported one person at a time. Same staff +
  //    same date always updates the existing report instead of duplicating it.
  const runImport = async (rows, opts = {}) => {
    if (!rows.length) throw new Error('The file is empty.');

    // Header aliases + flat-row parsing live in staff/staffUtils.js so the
    // importer and the QA tests read a sheet exactly the same way.
    const built = buildImportEntries(rows);

    // Normalise every source row/block into the same entry shape.
    let entries = [];
    if (built.flat) {
      entries = built.entries;
    } else if (built.sheet) {
      entries = parseSheetBlocks(rows);
    } else {
      throw new Error('Unrecognised format — download the "Excel Template" or "Sheet Template" and fill that.');
    }
    const flat = built.flat;

    let added = 0, updated = 0, merged = 0, skipped = 0, ignored = 0;
    const problems = [];

    // ── one staff member at a time ──
    const target = opts.onlyStaff && opts.onlyStaff !== 'All'
      ? staff.find(s => s.id === opts.onlyStaff || s.name === opts.onlyStaff) || null
      : null;
    if (opts.onlyStaff && !target) {
      throw new Error(`No staff record matches “${opts.onlyStaff}” — pick them from the staff list first.`);
    }
    const sheetNames = [...new Set(entries.map(e => String(e.name || '').trim()).filter(Boolean))];
    if (target) {
      entries = entries.filter(e => !!findStaffBySheetName([target], e.name));
      ignored = sheetNames.filter(n => !findStaffBySheetName([target], n)).length;
    }

    // Same person + same day written twice inside one import must not create
    // two report rows (the Google Sheet does that with split blocks).
    const seen = new Map();

    for (const it of entries) {
      const rawName = String(it.name || '').trim();
      const date = it.date;
      if (!rawName || !date) { skipped++; if (rawName && it.rawDate) problems.push(`bad date "${it.rawDate}" (${rawName})`); continue; }
      if (/example|delete this row/i.test(rawName)) { skipped++; continue; }

      // The ERP record wins over the sheet spelling: "Luksikka" and "Lukshi"
      // must not become two people in the report.
      const match = findStaffBySheetName(staff, rawName) || staff.find(s => nameMatches(s.name || '', rawName));
      const name = (match && match.name) || rawName;
      if (match && name !== rawName) problems.push(`"${rawName}" → ${name}`);
      const authUid = (match && (match.authUid || match.id)) || '';
      const arrival = it.arrival || '', lunchStart = it.lunchStart || '', lunchEnd = it.lunchEnd || '', departure = it.departure || '';
      const calc = arrival && departure
        ? calculateAttendanceHours(arrival, lunchStart, lunchEnd, departure) : {};
      let tasks = (it.tasks || []).map((t, i) => ({ no: i + 1, ...t }));

      const key = `${name.toLowerCase()}|${date}`;
      const earlier = seen.get(key);
      const prev = earlier ? earlier.payload : null;
      if (prev) {
        const byText = new Set(prev.tasks.map(t => normTxt(t.description)));
        tasks.forEach(t => { if (!byText.has(normTxt(t.description))) prev.tasks.push({ ...t, no: prev.tasks.length + 1 }); });
        tasks = prev.tasks;
        merged++;
      }
      const firstOf = (field) => prev && prev[field] ? prev[field] : (it[field] || '');
      const existingOnFile = updates.find(u => u.date === date && (
        (authUid && (u.authUid === authUid || u.staffId === authUid)) ||
        sameStaffName(u.name || u.staffName || '', name)
      ));
      const existing = existingOnFile && !earlier ? existingOnFile : null;

      const payload = {
        name,
        // the staff record's role keeps ONE position per person in the export
        position: (match && match.role) || it.position || 'Staff',
        location: firstOf('location') || 'SMART Trincomalee',
        date,
        day: it.day || getDayName(date),
        workMode: firstOf('workMode') || 'On-Site / Office',
        arrival: firstOf('arrival'), lunchStart: firstOf('lunchStart'),
        lunchEnd: firstOf('lunchEnd'), departure: firstOf('departure'),
        lunchDuration: firstOf('lunchDuration') || calc.lunchDuration || '—',
        totalWorkHours: firstOf('totalWorkHours') || calc.totalWorkHours || '—',
        tasks,
        remarks: [prev && prev.remarks, it.remarks].filter(Boolean).join(' · '),
        planTomorrow: it.planTomorrow || (prev && prev.planTomorrow) || '',
        staffId: (match && match.id) || authUid,
        staffName: name,
        authUid,
        workDescription: tasks.map(t => `${t.start}${t.end ? `-${t.end}` : ''}: ${t.description}`).join(' | '),
        items: tasks.map(t => t.description),
        status: tasks.length && tasks.every(t => t.status === 'Completed') ? 'Completed' : 'Pending',
        updatedAt: serverTimestamp(),
      };
      if (name !== rawName) payload.sheetName = rawName;

      const id = earlier ? earlier.id : (existing ? existing.id : null);
      const isNew = !earlier && !existing;
      if (live) {
        if (id) {
          await updateDoc(doc(db, 'dailyUpdates', id), payload);
          seen.set(key, { id, payload });
        } else {
          payload.submittedAt = serverTimestamp();
          payload.createdAt = serverTimestamp();
          const ref = await addDoc(collection(db, 'dailyUpdates'), payload);
          seen.set(key, { id: ref.id, payload });
        }
      } else {
        const localId = id || `imp-${Date.now()}-${added}-${updated}-${merged}`;
        if (!id) {
          setUpdates(prev2 => [{ id: localId, ...payload, submittedAt: Date.now() }, ...prev2]);
        } else {
          setUpdates(prev2 => prev2.map(u => u.id === id ? { ...u, ...payload, updatedAt: Date.now() } : u));
        }
        seen.set(key, { id: localId, payload });
      }
      if (isNew) added++;
      else if (!earlier) updated++;
    }

    if (!added && !updated && !merged && !skipped) {
      throw new Error(target
        ? `No dated rows for ${target.name} in this sheet — names found: ${sheetNames.join(', ') || 'none'}.`
        : 'No dated rows found — make sure each day has a DATE cell.');
    }
    const dates = [...new Set(entries.map(e => e.date).filter(Boolean))].sort();
    return {
      added, updated, merged, skipped, ignored, problems,
      label: flat ? 'one row per day' : 'Sheet format',
      targetName: target ? target.name : '',
      dateFrom: dates[0] || '', dateTo: dates[dates.length - 1] || '',
      staffCount: new Set(entries.map(e => (e.name || '').trim()).filter(Boolean)).size,
    };
  };

  const summarize = ({ added, updated, merged, skipped, ignored, problems, label, targetName, dateFrom, dateTo, staffCount }) =>
    `Import complete (${label})${targetName ? ` — ${targetName}` : ''}: ` +
    `${added} new, ${updated} updated${merged ? `, ${merged} day${merged === 1 ? '' : 's'} merged from duplicate rows` : ''}` +
    `${ignored ? `, ${ignored} other name${ignored === 1 ? '' : 's'} left alone` : ''}` +
    `${skipped ? `, ${skipped} skipped` : ''}` +
    (dateFrom ? ` · ${staffCount || 1} staff · ${prettyDate(dateFrom)}${dateTo && dateTo !== dateFrom ? ` → ${prettyDate(dateTo)}` : ''}` : '') +
    (problems.length ? ` (${problems.slice(0, 3).join('; ')}${problems.length > 3 ? '…' : ''})` : '');

  const handleImportFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setImportMsg(null);
    try {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      let rows;
      if (ext === 'xlsx' || ext === 'xls') {
        const ExcelJS = (await import('exceljs')).default;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await file.arrayBuffer());
        rows = xlsxToRows(wb.worksheets[0]);
      } else {
        rows = parseCsv((await file.text()).replace(/^\uFEFF/, ''));
      }
      const res = await runImport(rows);
      setImportMsg({ kind: res.problems.length ? 'warn' : 'ok', text: summarize(res) });
    } catch (err) {
      console.error(err);
      setImportMsg({ kind: 'err', text: `Import failed — ${err.message || err}` });
    } finally {
      setImporting(false);
    }
  };

  // ── Google Sheet import — link first, copy/paste as the reliable fallback ──
  const importFromSheetLink = async () => {
    const id = sheetIdFromUrl(sheetUrl);
    if (!id) { setSheetMsg({ kind: 'err', text: 'Paste the full Google Sheets link (…/spreadsheets/d/…).' }); return; }
    setSheetBusy(true); setSheetMsg(null);
    try {
      // gviz CSV is the same feed "Download → CSV" produces. Private sheets
      // (and many browsers) block this read — the paste box below always works.
      const res = await fetch(
        `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv&gid=${sheetGidFromUrl(sheetUrl)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error(`Google returned HTTP ${res.status} — set the sheet to “Anyone with the link → Viewer”.`);
      const text = await res.text();
      if (/^\s*</.test(text)) throw new Error('Google sent the sign-in page — share the sheet with “Anyone with the link”.');
      const result = await runImport(parseDelimited(text), { onlyStaff: sheetStaff });
      const summary = summarize(result);
      setSheetMsg({ kind: result.problems.length ? 'warn' : 'ok', text: summary });
      setImportMsg({ kind: result.problems.length ? 'warn' : 'ok', text: summary });
    } catch (e) {
      console.error(e);
      setSheetMsg({
        kind: 'err',
        text: `Could not read the link directly (${e.message || e}). Google blocks browser reads for many sheets — tap “Download CSV” and import that file, or copy the cells and paste them below.`,
      });
    } finally { setSheetBusy(false); }
  };

  const importFromPastedCells = async () => {
    if (!sheetPaste.trim()) { setSheetMsg({ kind: 'err', text: 'Paste the copied sheet cells first.' }); return; }
    setSheetBusy(true); setSheetMsg(null);
    try {
      const result = await runImport(parseDelimited(sheetPaste), { onlyStaff: sheetStaff });
      const summary = summarize(result);
      setSheetMsg({ kind: result.problems.length ? 'warn' : 'ok', text: summary });
      setImportMsg({ kind: result.problems.length ? 'warn' : 'ok', text: summary });
      setSheetPaste('');
    } catch (e) {
      console.error(e);
      setSheetMsg({ kind: 'err', text: e.message || 'Could not read the pasted rows.' });
    } finally { setSheetBusy(false); }
  };

  const openSheetCsv = () => {
    const id = sheetIdFromUrl(sheetUrl);
    if (!id) { setSheetMsg({ kind: 'err', text: 'Paste the full Google Sheets link first.' }); return; }
    window.open(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${sheetGidFromUrl(sheetUrl)}`, '_blank', 'noopener');
    setSheetMsg({ kind: 'warn', text: 'CSV download opened — save it, then use “Import Excel (xlsx / csv)” to bring it in.' });
  };

  // ── Send a pre-filled work-log sheet to staff (one request per person) ──
  //  opts.auto = "auto daily sheet" — the staff portal generates the rows
  //  from their assigned work + attendance, so there is nothing to type.
  const sendSheet = async (targets, opts = {}) => {
    const list = (targets || []).filter(s => s && (s.authUid || s.id) && s.name);
    if (!list.length) { setReqMsg({ kind: 'err', text: 'No staff to send to.' }); return; }
    const auto = opts.auto !== undefined ? opts.auto : rangeMode === 'day';
    const period = auto ? 'day' : rangeMode;
    const start = auto ? todayKey() : rangeMode === 'week' ? weekStart : monthStart;
    const end = auto ? todayKey() : rangeEnd;
    const label = auto ? `Today · ${fmtShort(todayKey())} (${getDayName(todayKey())})` : rangeLabel;
    setSendingReq(true);
    setReqMsg(null);
    try {
      if (live) {
        for (const s of list) {
          const uid = s.authUid || s.id;
          await addDoc(collection(db, 'reportRequests'), {
            staffUid: uid,
            staffName: s.name,
            position: s.role || s.position || '',
            location: s.location || '',
            period, rangeStart: start, rangeEnd: end, rangeLabel: label,
            auto,
            status: 'Requested',
            requestedAt: serverTimestamp(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        setRequests(prev => [
          ...list.map((s, i) => ({
            id: `req-dev-${Date.now()}-${i}`, staffUid: s.authUid || s.id, staffName: s.name,
            position: s.role || '', location: s.location || '',
            period, rangeStart: start, rangeEnd: end, rangeLabel: label, auto, status: 'Requested',
            requestedAt: Date.now(),
          })),
          ...prev,
        ]);
      }
      setReqMsg({
        kind: 'ok',
        text: auto
          ? `Auto daily sheet sent to ${list.length} staff member${list.length > 1 ? 's' : ''} — rows are filled from their assigned work, they only mark Done / Pending.`
          : `Sheet sent to ${list.length} staff member${list.length > 1 ? 's' : ''} for ${label}. They'll see it in their portal under “Work Sheets”.`,
      });
    } catch (err) {
      console.error(err);
      setReqMsg({ kind: 'err', text: `Could not send — ${err.message || err}` });
    } finally {
      setSendingReq(false);
    }
  };
  const sendToAll = () => sendSheet(staff);
  const sendAutoToAll = () => {
    // Jump to the sent-sheet card so the result message is visible.
    setViewMode('range');
    setRangeMode('day');
    return sendSheet(staff, { auto: true });
  };

  // ── Staff picker for "Send Sheet" ──────────────────────────────
  const staffKey = s => s.authUid || s.id;
  const toggleStaffPick = (s) => {
    const key = staffKey(s);
    setSelectedStaffIds(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };
  const selectAllStaff = () => setSelectedStaffIds(new Set(staff.map(staffKey)));
  const clearStaffPick   = () => setSelectedStaffIds(new Set());
  const sendToSelected = async () => {
    const targets = staff.filter(s => selectedStaffIds.has(staffKey(s)));
    if (!targets.length) { setReqMsg({ kind: 'err', text: 'Select at least one staff member first.' }); return; }
    await sendSheet(targets);
    setSelectedStaffIds(new Set());
    setPickerOpen(false);
  };

  // ── Download a staff's returned file (SDK read, never a public URL) ──
  const downloadReturned = async (req, mode = 'file') => {
    if (!req.returnedPath) return;
    try {
      const bytes = await getBytes(storageRef(storage, req.returnedPath));
      if (mode === 'import') {
        setImporting(true); setImportMsg(null);
        const ExcelJS = (await import('exceljs')).default;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(bytes);
        const rows = xlsxToRows(wb.worksheets[0]);
        const res = await runImport(rows);
        setImportMsg({ kind: res.problems.length ? 'warn' : 'ok', text: `Returned sheet (${req.staffName}) — ${summarize(res)}` });
        return;
      }
      const url = URL.createObjectURL(new Blob([bytes]));
      const a = document.createElement('a');
      a.href = url; a.download = req.returnedName || `${req.staffName}-WORK-LOG.xlsx`; a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      setImportMsg({ kind: 'err', text: `Could not read the returned sheet — ${err.message || err}` });
    } finally {
      setImporting(false);
    }
  };

  const deleteRequest = async (req) => {
    if (!window.confirm(`Delete this request for ${req.staffName}?`)) return;
    try {
      if (live) {
        if (req.returnedPath) { try { await deleteObject(storageRef(storage, req.returnedPath)); } catch { /* ignore */ } }
        await deleteDoc(doc(db, 'reportRequests', req.id));
      } else {
        setRequests(prev => prev.filter(r => r.id !== req.id));
      }
    } catch (err) { alert('Delete failed: ' + (err.message || err)); }
  };

  // Marks a returned sheet approved. For an auto daily sheet the "Done"
  // rows are pushed into the staff member's assignments, so the project
  // side (and the client portal) shows the work as finished too.
  const markApproved = async (req) => {
    const marks = updates.find(u => u.sheetId === req.id) || null;
    try {
      if (live) await updateDoc(doc(db, 'reportRequests', req.id), { status: 'Approved', updatedAt: serverTimestamp() });
      else setRequests(prev => prev.map(r => r.id === req.id ? { ...r, status: 'Approved' } : r));

      if (live && req.auto && marks) {
        const done = (marks.tasks || []).filter(t => t.assignmentId && t.status === 'Completed');
        for (const t of done) {
          try {
            await updateDoc(doc(db, 'workAssignments', t.assignmentId), {
              status: 'Completed', progress: 100, updatedAt: serverTimestamp(),
            });
          } catch (e) {
            // Assignment may have been deleted — the approval still stands.
            console.error('assignment sync skipped', t.assignmentId, e);
          }
        }
      }
    } catch (err) { alert('Could not update: ' + (err.message || err)); }
  };


  // The range views export as real PDFs (exportPdf / exportRangePdf) — the
  // old browser-print tab is gone, so every report leaves as a file.

  if (loading) {
    return <div style={{ padding: 60, textAlign: 'center', color: C.muted, fontSize: 13 }}>Loading staff daily reports…</div>;
  }

  return (
    // Capped + centred so the summary cards and report sheets never stretch
    // edge-to-edge on a wide monitor.
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', maxWidth: 1320, margin: '0 auto' }}>

      {loadError && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 10,
          background: 'rgba(240,90,103,0.1)', border: '1px solid rgba(240,90,103,0.35)', color: C.red, fontSize: 12
        }}>
          <AlertTriangle size={14} /> {loadError}
        </div>
      )}

      {/* Summary metrics row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <div style={{
          padding: '14px 18px', borderRadius: 12, background: 'rgba(10,24,56,0.7)',
          border: `1px solid ${C.border}`, display: 'flex', flexDirection: 'column', gap: 4
        }}>
          <div style={{ fontSize: 11, color: C.muted }}>Total Daily Reports</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: C.text }}>{updates.length}</div>
        </div>
        <div style={{
          padding: '14px 18px', borderRadius: 12, background: 'rgba(24,199,122,0.06)',
          border: '1px solid rgba(24,199,122,0.2)', display: 'flex', flexDirection: 'column', gap: 4
        }}>
          <div style={{ fontSize: 11, color: C.green }}>Completed Reports</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: C.green }}>{completedCount}</div>
        </div>
        <div style={{
          padding: '14px 18px', borderRadius: 12, background: 'rgba(245,185,66,0.06)',
          border: '1px solid rgba(245,185,66,0.2)', display: 'flex', flexDirection: 'column', gap: 4
        }}>
          <div style={{ fontSize: 11, color: C.amber }}>Pending / In Progress</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: C.amber }}>{pendingCount}</div>
        </div>
        <div style={{
          padding: '14px 18px', borderRadius: 12, background: 'rgba(0,102,255,0.06)',
          border: `1px solid ${C.borderHi}`, display: 'flex', flexDirection: 'column', gap: 4
        }}>
          <div style={{ fontSize: 11, color: C.cyan }}>Submitted Today</div>
          <div style={{ fontSize: 20, fontWeight: 900, color: C.cyan }}>{todayCount}</div>
        </div>
      </div>

      {/* View mode toggle + Excel import tools */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', border: `1px solid ${C.border}`, borderRadius: 10, overflow: 'hidden', background: 'rgba(10,24,56,0.7)' }}>
          <button
            onClick={() => setViewMode('daily')}
            style={{
              padding: '8px 16px', fontSize: 11, fontWeight: 800, cursor: 'pointer', border: 'none',
              display: 'flex', alignItems: 'center', gap: 6, transition: 'all 0.15s ease',
              background: viewMode === 'daily' ? 'rgba(0,102,255,0.2)' : 'transparent',
              color: viewMode === 'daily' ? C.cyan : C.muted,
            }}
          >
            <FileText size={12} /> Daily Reports
          </button>
          <button
            onClick={() => setViewMode('range')}
            style={{
              padding: '8px 16px', fontSize: 11, fontWeight: 800, cursor: 'pointer', border: 'none',
              display: 'flex', alignItems: 'center', gap: 6, transition: 'all 0.15s ease',
              background: viewMode === 'range' ? 'rgba(139,92,246,0.2)' : 'transparent',
              color: viewMode === 'range' ? C.violet : C.muted,
            }}
          >
            <Calendar size={12} /> Today / Week / Month
          </button>
        </div>

        <button
          onClick={sendAutoToAll}
          disabled={sendingReq || staff.length === 0}
          title="Auto-generate today's work sheet from each staff member's assigned work + check-in time and send it to everyone — they only tap Done / In progress / Pending"
          style={{
            padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
            background: 'rgba(139,92,246,0.16)', color: C.violet, border: '1px solid rgba(139,92,246,0.4)',
            display: 'flex', alignItems: 'center', gap: 6,
            opacity: (sendingReq || staff.length === 0) ? 0.6 : 1,
          }}
        >
          <Send size={12} /> {sendingReq ? 'Sending…' : "Send Today's Auto Sheet to All"}
        </button>

        <button
          onClick={downloadTemplate}
          title="Download the .xlsx import template — fill one row per staff member per day, then Import"
          style={{
            padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
            background: 'rgba(0,217,255,0.08)', color: C.cyan, border: `1px solid ${C.borderHi}`,
            display: 'flex', alignItems: 'center', gap: 6,
          }}
        >
          <Download size={12} /> Excel Template
        </button>

        <button
          onClick={() => downloadSheetTemplate()}
          title="Download a blank IT TEAM DAILY WORK LOG template (.xlsx) — one block per day, 6 task rows each, for the selected Week/Month"
          style={{
            padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
            background: 'rgba(0,217,255,0.08)', color: C.cyan, border: `1px solid ${C.borderHi}`,
            display: 'flex', alignItems: 'center', gap: 6,
          }}
        >
          <FileText size={12} /> Blank Sheet Template
        </button>

        <button
          onClick={() => fileRef.current && fileRef.current.click()}
          disabled={importing}
          title="Import a filled template (.xlsx or .csv). Old data is added; same staff + date rows update existing reports."
          style={{
            padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
            background: importing ? 'rgba(10,24,56,0.4)' : 'rgba(139,92,246,0.12)',
            color: C.violet, border: '1px solid rgba(139,92,246,0.35)',
            display: 'flex', alignItems: 'center', gap: 6, opacity: importing ? 0.6 : 1,
          }}
        >
          <Upload size={12} /> {importing ? 'Importing…' : 'Import Excel (xlsx / csv)'}
        </button>
        <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleImportFile} style={{ display: 'none' }} />

        <button
          onClick={() => { setSheetOpen(true); setSheetMsg(null); }}
          title="Bring in the existing Google Sheet (4 people's daily work) — paste the link, or copy the cells and paste them in"
          style={{
            padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
            background: 'rgba(24,199,122,0.10)', color: C.green, border: '1px solid rgba(24,199,122,0.35)',
            display: 'flex', alignItems: 'center', gap: 6,
          }}
        >
          <FileSpreadsheet size={12} /> Google Sheet Import
        </button>

      </div>

      {importMsg && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderRadius: 10, fontSize: 12,
          background: importMsg.kind === 'err' ? 'rgba(240,90,103,0.1)' : importMsg.kind === 'warn' ? 'rgba(245,185,66,0.1)' : 'rgba(24,199,122,0.1)',
          border: `1px solid ${importMsg.kind === 'err' ? 'rgba(240,90,103,0.35)' : importMsg.kind === 'warn' ? 'rgba(245,185,66,0.35)' : 'rgba(24,199,122,0.35)'}`,
          color: importMsg.kind === 'err' ? C.red : importMsg.kind === 'warn' ? C.amber : C.green
        }}>
          {importMsg.kind === 'ok' ? <Check size={14} /> : <AlertTriangle size={14} />} {importMsg.text}
        </div>
      )}

      {viewMode === 'daily' && (
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ width: 160 }}>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>Date</label>
          <input
            type="date"
            value={dateF}
            onChange={e => setDateF(e.target.value)}
            style={{
              width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 10,
              padding: '9px 12px', color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box'
            }}
          />
        </div>

        <div style={{ width: 150 }}>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>From</label>
          <input
            type="date"
            value={fromF}
            onChange={e => setFromF(e.target.value)}
            style={{
              width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 10,
              padding: '9px 12px', color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box'
            }}
          />
        </div>

        <div style={{ width: 150 }}>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>To</label>
          <input
            type="date"
            value={toF}
            onChange={e => setToF(e.target.value)}
            style={{
              width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 10,
              padding: '9px 12px', color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box'
            }}
          />
        </div>

        <button
          onClick={applyFullPeriod}
          disabled={!fullFrom}
          title="Filter every report the ERP holds, so the Excel / PDF export covers the full period"
          style={{
            padding: '9px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
            background: (fromF || toF) ? 'rgba(0,102,255,0.14)' : 'rgba(10,24,56,0.8)',
            color: (fromF || toF) ? C.cyan : C.muted,
            border: `1px solid ${(fromF || toF) ? 'rgba(0,102,255,0.4)' : C.border}`,
            display: 'flex', alignItems: 'center', gap: 6, opacity: fullFrom ? 1 : 0.5,
          }}
        >
          <FileText size={12} /> Full Period{fullFrom ? ` (${prettyDate(fullFrom)} → ${prettyDate(fullTo)})` : ''}
        </button>

        <div style={{ width: 170 }}>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>Staff Member</label>
          <select
            value={staffF}
            onChange={e => setStaffF(e.target.value)}
            style={{
              width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 10,
              padding: '9px 12px', color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box', cursor: 'pointer'
            }}
          >
            <option value="All">All Staff</option>
            {staff.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
          </select>
        </div>

        <div style={{ width: 150 }}>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>Status</label>
          <select
            value={statusF}
            onChange={e => setStatusF(e.target.value)}
            style={{
              width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 10,
              padding: '9px 12px', color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box', cursor: 'pointer'
            }}
          >
            <option value="All">All Statuses</option>
            <option value="Completed">Completed</option>
            <option value="Pending">Pending</option>
          </select>
        </div>

        <div style={{ flex: 1, minWidth: 200 }}>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>Search Description</label>
          <div style={{ position: 'relative' }}>
            <Search size={13} style={{ position: 'absolute', left: 12, top: 11, color: C.muted }} />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by keywords or task..."
              style={{
                width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 10,
                padding: '9px 12px 9px 34px', color: C.text, fontSize: 12, outline: 'none', boxSizing: 'border-box'
              }}
            />
          </div>
        </div>

        {(dateF || fromF || toF || staffF !== 'All' || statusF !== 'All' || search) && (
          <button
            onClick={() => { setDateF(''); setFromF(''); setToF(''); setStaffF('All'); setStatusF('All'); setSearch(''); }}
            style={{
              padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 700, cursor: 'pointer',
              background: 'rgba(10,24,56,0.8)', color: C.cyan, border: `1px solid ${C.border}`
            }}
          >
            Reset Filters
          </button>
        )}

        <button
          onClick={exportExcel}
          disabled={filtered.length === 0 || exporting}
          title="Download the filtered reports as a formatted Excel workbook (.xlsx) — grouped per staff member, dates in order"
          style={{
            padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
            background: filtered.length === 0 ? 'rgba(10,24,56,0.4)' : 'rgba(24,199,122,0.12)',
            color: C.green, border: '1px solid rgba(24,199,122,0.35)',
            display: 'flex', alignItems: 'center', gap: 6,
            opacity: (filtered.length === 0 || exporting) ? 0.5 : 1,
          }}
        >
          <Download size={12} /> {exporting ? 'Building…' : `Export Excel (${filtered.length})`}
        </button>

        <div style={{ position: 'relative' }}>
          <button
            onClick={() => setPdfMenu(pdfMenu === 'main' ? null : 'main')}
            disabled={filtered.length === 0}
            title="Download the filtered reports as a PDF file, grouped per staff member"
            style={{
              padding: '8px 14px', borderRadius: 10, fontSize: 11, fontWeight: 800, cursor: 'pointer',
              background: filtered.length === 0 ? 'rgba(10,24,56,0.4)' : 'rgba(0,102,255,0.12)',
              color: C.cyan, border: '1px solid rgba(0,102,255,0.35)',
              display: 'flex', alignItems: 'center', gap: 6,
              opacity: filtered.length === 0 ? 0.5 : 1,
            }}
          >
            <Download size={12} /> Export PDF ▾
          </button>
          {pdfMenu === 'main' && (
            <div style={{
              position: 'absolute', top: '100%', left: 0, marginTop: 4, zIndex: 50,
              background: 'rgba(10,24,56,0.95)', border: `1px solid ${C.border}`, borderRadius: 10,
              padding: 4, minWidth: 180, boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
            }}>
              <button onClick={() => { setPdfMenu(null); exportPdf('a4'); }} style={{
                display: 'block', width: '100%', padding: '9px 12px', background: 'transparent', border: 'none',
                color: C.text, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', borderRadius: 8, textAlign: 'left',
              }} onMouseOver={e => e.currentTarget.style.background = 'rgba(0,102,255,0.15)'}
                 onMouseOut={e => e.currentTarget.style.background = 'transparent'}>
                🖨️ A4 PDF (Print)
              </button>
              <button onClick={() => { setPdfMenu(null); exportPdf('mobile'); }} style={{
                display: 'block', width: '100%', padding: '9px 12px', background: 'transparent', border: 'none',
                color: C.text, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', borderRadius: 8, textAlign: 'left',
              }} onMouseOver={e => e.currentTarget.style.background = 'rgba(0,102,255,0.15)'}
                 onMouseOut={e => e.currentTarget.style.background = 'transparent'}>
                📱 Mobile PDF (Phone)
              </button>
            </div>
          )}
        </div>
      </div>
      )}

      {/* ── Weekly / Monthly Report view (per staff) ── */}
      {viewMode === 'range' && (
        <ERPPanel>
          <ERPPanelHeader
            title={`${rangeTitle} Work Report — ${rangeLabel}`}
            icon="📅"
            action={
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  onClick={() => { setPickerOpen(v => !v); setReqMsg(null); }}
                  disabled={sendingReq || staff.length === 0}
                  title="Choose which staff members receive this sheet"
                  style={{
                    padding: '6px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                    background: 'rgba(34,211,238,0.12)', color: C.cyan, border: '1px solid rgba(34,211,238,0.35)',
                    display: 'flex', alignItems: 'center', gap: 5, opacity: (sendingReq || staff.length === 0) ? 0.6 : 1,
                  }}
                >
                  <Send size={12} /> Send Sheet {pickerOpen ? '▲' : '▼'}
                </button>
                <button
                  onClick={sendToAll}
                  disabled={sendingReq || staff.length === 0}
                  title={`Send this ${rangeUnit}'s pre-filled sheet to ALL staff via their portal`}
                  style={{
                    padding: '6px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                    background: 'rgba(139,92,246,0.14)', color: C.violet, border: '1px solid rgba(139,92,246,0.35)',
                    display: 'flex', alignItems: 'center', gap: 5, opacity: (sendingReq || staff.length === 0) ? 0.6 : 1,
                  }}
                >
                  <Send size={12} /> {sendingReq ? 'Sending…' : 'Send to All Staff'}
                </button>
                <button
                  onClick={exportRange}
                  disabled={rangeReports.length === 0 || exporting}
                  title={`Download this ${rangeUnit}'s report as a formatted Excel workbook (.xlsx)`}
                  style={{
                    padding: '6px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                    background: 'rgba(24,199,122,0.12)', color: C.green, border: '1px solid rgba(24,199,122,0.35)',
                    display: 'flex', alignItems: 'center', gap: 5,
                    opacity: (rangeReports.length === 0 || exporting) ? 0.5 : 1,
                  }}
                >
                  <Download size={12} /> {exporting ? 'Building…' : `Export ${rangeTitle} Excel`}
                </button>
                <div style={{ position: 'relative' }}>
                  <button
                    onClick={() => setPdfMenu(pdfMenu === 'range' ? null : 'range')}
                    disabled={rangeReports.length === 0}
                    title={`Download this ${rangeUnit}'s report as a PDF file`}
                    style={{
                      padding: '6px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                      background: 'rgba(0,102,255,0.12)', color: C.cyan, border: '1px solid rgba(0,102,255,0.35)',
                      display: 'flex', alignItems: 'center', gap: 5,
                      opacity: rangeReports.length === 0 ? 0.5 : 1,
                    }}
                  >
                    <Download size={12} /> Export {rangeTitle} PDF ▾
                  </button>
                  {pdfMenu === 'range' && (
                    <div style={{
                      position: 'absolute', top: '100%', right: 0, marginTop: 4, zIndex: 50,
                      background: 'rgba(10,24,56,0.95)', border: `1px solid ${C.border}`, borderRadius: 10,
                      padding: 4, minWidth: 180, boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                    }}>
                      <button onClick={() => { setPdfMenu(null); exportRangePdf('a4'); }} style={{
                        display: 'block', width: '100%', padding: '9px 12px', background: 'transparent', border: 'none',
                        color: C.text, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', borderRadius: 8, textAlign: 'left',
                      }} onMouseOver={e => e.currentTarget.style.background = 'rgba(0,102,255,0.15)'}
                         onMouseOut={e => e.currentTarget.style.background = 'transparent'}>
                        🖨️ A4 PDF (Print)
                      </button>
                      <button onClick={() => { setPdfMenu(null); exportRangePdf('mobile'); }} style={{
                        display: 'block', width: '100%', padding: '9px 12px', background: 'transparent', border: 'none',
                        color: C.text, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', borderRadius: 8, textAlign: 'left',
                      }} onMouseOver={e => e.currentTarget.style.background = 'rgba(0,102,255,0.15)'}
                         onMouseOut={e => e.currentTarget.style.background = 'transparent'}>
                        📱 Mobile PDF (Phone)
                      </button>
                    </div>
                  )}
                </div>
              </div>
            }
          />

          {/* ── Staff picker (opens from "Send Sheet ▼") ── */}
          {pickerOpen && (
            <div style={{
              margin: '0 18px 4px', padding: 12, borderRadius: 10,
              background: 'rgba(34,211,238,0.05)', border: '1px solid rgba(34,211,238,0.25)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 11, fontWeight: 800, color: C.cyan }}>
                  Select staff for <span style={{ color: C.text }}>{rangeLabel}</span> — {selectedStaffIds.size} of {staff.length} chosen
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={selectAllStaff} style={{ padding: '3px 10px', borderRadius: 6, fontSize: 10, fontWeight: 800, cursor: 'pointer', background: 'rgba(255,255,255,0.06)', color: C.text, border: `1px solid ${C.border}` }}>Select All</button>
                  <button onClick={clearStaffPick} style={{ padding: '3px 10px', borderRadius: 6, fontSize: 10, fontWeight: 800, cursor: 'pointer', background: 'transparent', color: C.muted, border: `1px solid ${C.border}` }}>Clear</button>
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 180, overflowY: 'auto' }}>
                {staff.map(s => {
                  const key = staffKey(s);
                  const on = selectedStaffIds.has(key);
                  return (
                    <button
                      key={key}
                      onClick={() => toggleStaffPick(s)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 7, padding: '7px 11px', borderRadius: 8, cursor: 'pointer',
                        fontSize: 11, fontWeight: 700, transition: 'all .15s',
                        background: on ? 'rgba(34,211,238,0.16)' : 'rgba(255,255,255,0.04)',
                        color: on ? C.cyan : C.muted,
                        border: `1px solid ${on ? 'rgba(34,211,238,0.5)' : C.border + '40'}`,
                      }}
                    >
                      <span style={{
                        width: 15, height: 15, borderRadius: 4, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        background: on ? C.cyan : 'transparent', border: `1.5px solid ${on ? C.cyan : C.border}`, color: '#040D1F', fontSize: 10, fontWeight: 900,
                      }}>{on ? '✓' : ''}</span>
                      <span>
                        {s.name}
                        <span style={{ display: 'block', fontSize: 9, fontWeight: 600, color: on ? C.cyan : C.muted, opacity: .75 }}>{s.role || s.position || 'Staff'}</span>
                      </span>
                    </button>
                  );
                })}
                {staff.length === 0 && (
                  <span style={{ fontSize: 11, color: C.muted }}>No staff found — add staff in ERP → Staff first.</span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                <button
                  onClick={sendToSelected}
                  disabled={sendingReq || selectedStaffIds.size === 0}
                  style={{
                    padding: '7px 14px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                    background: selectedStaffIds.size ? 'rgba(34,211,238,0.18)' : 'rgba(255,255,255,0.05)',
                    color: selectedStaffIds.size ? C.cyan : C.muted,
                    border: '1px solid rgba(34,211,238,0.4)', opacity: (sendingReq || selectedStaffIds.size === 0) ? 0.6 : 1,
                  }}
                >
                  {sendingReq ? 'Sending…' : `Send Sheet to ${selectedStaffIds.size} Staff`}
                </button>
                <button onClick={() => setPickerOpen(false)} style={{ padding: '7px 14px', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer', background: 'transparent', color: C.muted, border: `1px solid ${C.border}` }}>Cancel</button>
                {reqMsg && (
                  <span style={{ fontSize: 10.5, fontWeight: 700, color: reqMsg.kind === 'err' ? C.red : reqMsg.kind === 'warn' ? C.amber : C.green }}>{reqMsg.text}</span>
                )}
              </div>
            </div>
          )}

          {/* Today / Week / Month mode + range navigator */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px', borderBottom: `1px solid ${C.border}30`, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', border: `1px solid ${C.border}`, borderRadius: 8, overflow: 'hidden' }}>
              {['day', 'week', 'month'].map(m => (
                <button
                  key={m}
                  onClick={() => setRangeMode(m)}
                  style={{
                    padding: '5px 12px', fontSize: 10.5, fontWeight: 800, cursor: 'pointer', border: 'none',
                    background: rangeMode === m ? 'rgba(139,92,246,0.22)' : 'transparent',
                    color: rangeMode === m ? C.violet : C.muted,
                  }}
                >
                  {m === 'day' ? 'Today' : m === 'week' ? 'Week' : 'Month'}
                </button>
              ))}
            </div>
            {rangeMode !== 'day' && (
              <button
                onClick={() => rangeMode === 'week'
                  ? setWeekStart(w => isoAdd(w, -7))
                  : setMonthStart(m => addMonths(m, -1))}
                style={{ padding: 6, borderRadius: 8, cursor: 'pointer', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, color: C.cyan, display: 'flex' }}
              >
                <ChevronLeft size={14} />
              </button>
            )}
            <div style={{ fontSize: 13, fontWeight: 900, color: C.text }}>{rangeLabel}</div>
            {rangeMode !== 'day' && (
              <button
                onClick={() => rangeMode === 'week'
                  ? setWeekStart(w => isoAdd(w, 7))
                  : setMonthStart(m => addMonths(m, 1))}
                style={{ padding: 6, borderRadius: 8, cursor: 'pointer', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, color: C.cyan, display: 'flex' }}
              >
                <ChevronRight size={14} />
              </button>
            )}
            <button
              onClick={() => {
                if (rangeMode === 'week') setWeekStart(mondayOf(todayKey()));
                else if (rangeMode === 'month') setMonthStart(`${todayKey().slice(0, 7)}-01`);
              }}
              style={{ padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 11, fontWeight: 700, background: 'rgba(0,102,255,0.12)', border: `1px solid ${C.borderHi}`, color: C.cyan }}
            >
              {rangeMode === 'day' ? 'Today' : rangeMode === 'week' ? 'This Week' : 'This Month'}
            </button>
            <div style={{ flex: 1 }} />
            <span style={{ fontSize: 11, color: C.muted }}>
              <strong style={{ color: C.violet }}>{rangeStaff.length}</strong> staff • <strong style={{ color: C.cyan }}>{rangeReports.length}</strong> daily reports this {rangeUnit}
            </span>
          </div>

          {rangeStaff.length === 0 ? (
            <ERPEmpty
              icon="📅"
              title={`No reports this ${rangeUnit}`}
              sub={`Staff daily work reports for the selected ${rangeUnit} appear here grouped per person as a ${rangeTitle.toLowerCase()} summary.`}
            />
          ) : rangeStaff.map(([name, reps], gi) => {
            const hrs = reps.reduce((t, u) => t + (parseFloat(u.totalWorkHours || u.totalHours) || 0), 0);
            return (
              <div key={name} style={{ padding: '16px 18px', borderTop: gi > 0 ? `1px solid ${C.border}30` : 'none' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                  <ERPAvatar name={name} size={30} />
                  <span style={{ fontSize: 13, fontWeight: 900, color: C.text }}>{name}</span>
                  <span style={{ fontSize: 11, color: C.subtle }}>{(reps[0] && reps[0].position) || 'Staff'}</span>
                  <div style={{ flex: 1 }} />
                  <button
                    onClick={() => downloadSheetTemplate({ name, position: (reps[0] && reps[0].position) || '', location: (reps[0] && reps[0].location) || '' })}
                    title={`Download a pre-filled ${rangeAdj} sheet for ${name} to fill and send back`}
                    style={{
                      padding: '4px 10px', borderRadius: 6, fontSize: 10, fontWeight: 800, cursor: 'pointer',
                      background: 'rgba(0,217,255,0.1)', color: C.cyan, border: `1px solid ${C.borderHi}`,
                      display: 'flex', alignItems: 'center', gap: 4,
                    }}
                  >
                    <FileText size={11} /> Download Sheet
                  </button>
                  <button
                    onClick={() => sendSheet([{ name, authUid: reps[0] && (reps[0].authUid || reps[0].staffId), id: reps[0] && reps[0].staffId, position: reps[0] && reps[0].position, location: reps[0] && reps[0].location }])}
                    title={`Send the ${rangeAdj} sheet to ${name} through their portal`}
                    style={{
                      padding: '4px 10px', borderRadius: 6, fontSize: 10, fontWeight: 800, cursor: 'pointer',
                      background: 'rgba(139,92,246,0.12)', color: C.violet, border: '1px solid rgba(139,92,246,0.35)',
                      display: 'flex', alignItems: 'center', gap: 4,
                    }}
                  >
                    <Send size={11} /> Send Sheet
                  </button>
                  <span style={{
                    fontSize: 10, fontWeight: 800, padding: '3px 10px', borderRadius: 20,
                    background: 'rgba(24,199,122,0.12)', color: C.green, border: '1px solid rgba(24,199,122,0.3)'
                  }}>
                    {reps.length} days present
                  </span>
                  <span style={{
                    fontSize: 10, fontWeight: 800, padding: '3px 10px', borderRadius: 20,
                    background: 'rgba(0,217,255,0.1)', color: C.cyan, border: `1px solid ${C.borderHi}`
                  }}>
                    {hrs.toFixed(1)} hrs total
                  </span>
                </div>
                <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, overflowX: 'auto' }}>
                  {/* minWidth stops the description / remarks columns from being
                      squeezed into slivers — the card scrolls sideways instead. */}
                  <table style={{ width: '100%', minWidth: 780, borderCollapse: 'collapse', fontSize: 11.5 }}>
                    <thead>
                      <tr style={{ background: 'rgba(14,35,80,0.6)', color: C.muted, textTransform: 'uppercase' }}>
                        <th style={{ padding: '6px 8px', width: 70, textAlign: 'center' }}>DAY</th>
                        <th style={{ padding: '6px 8px', width: 85, textAlign: 'center' }}>DATE</th>
                        <th style={{ padding: '6px 8px', width: 65, textAlign: 'center' }}>ARRIVAL</th>
                        <th style={{ padding: '6px 8px', width: 70, textAlign: 'center' }}>DEPARTURE</th>
                        <th style={{ padding: '6px 8px', width: 75, textAlign: 'center' }}>TOTAL HRS</th>
                        <th style={{ padding: '6px 8px', minWidth: 240, textAlign: 'left' }}>WORK / DESCRIPTION</th>
                        <th style={{ padding: '6px 8px', minWidth: 190, textAlign: 'left' }}>REMARKS / PLAN</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reps.map(r => (
                        <tr key={r.id} style={{ borderTop: `1px solid ${C.border}20` }}>
                          <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 800, color: C.subtle }}>{r.day || getDayName(r.date)}</td>
                          <td style={{ padding: '6px 8px', textAlign: 'center', color: C.muted }}>{r.date}</td>
                          <td style={{ padding: '6px 8px', textAlign: 'center' }}>{r.arrival || r.startTime || '—'}</td>
                          <td style={{ padding: '6px 8px', textAlign: 'center' }}>{r.departure || r.endTime || '—'}</td>
                          <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 800, color: C.green }}>{r.totalWorkHours || r.totalHours || '—'}</td>
                          <td style={{ padding: '6px 8px', color: C.text, wordBreak: 'break-word', lineHeight: 1.5 }}>
                            {r.startingWorkSummary && (
                              <div style={{ fontSize: 10.5, color: C.cyan, marginBottom: 3, fontWeight: 700 }}>
                                📋 Briefing: {r.startingWorkSummary}
                              </div>
                            )}
                            {r.audioNote && (
                              <div style={{ fontSize: 10, color: C.violet, marginBottom: 3, fontWeight: 700 }}>
                                🎙 Voice Note ({r.audioNoteDuration || 'audio'})
                              </div>
                            )}
                            <div>{r.workDescription || (r.tasks || []).map(t => t.description).join(' | ') || (r.items || []).join(' | ') || '—'}</div>
                          </td>
                          <td style={{ padding: '6px 8px', wordBreak: 'break-word' }}>
                            {(r.remarks || r.notes) && <div style={{ color: C.amber, fontSize: 10.5 }}><strong>RMK:</strong> {r.remarks || r.notes}</div>}
                            {r.planTomorrow && <div style={{ color: C.violet, fontSize: 10.5 }}><strong>PLAN:</strong> {r.planTomorrow}</div>}
                            {!(r.remarks || r.notes || r.planTomorrow) && <span style={{ color: C.muted }}>—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </ERPPanel>
      )}

      {/* ── Sent Work Sheets — admin → staff → returned back ── */}
      {viewMode === 'range' && (
        <ERPPanel>
          <ERPPanelHeader
            title="Work Sheets Sent to Staff"
            icon="📤"
            action={
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, color: C.muted }}>{sortedRequests.length} request{sortedRequests.length === 1 ? '' : 's'}</span>
                <button
                  onClick={sendAutoToAll}
                  disabled={sendingReq || staff.length === 0}
                  title="Generate today's sheet from each staff member's assigned work and send it — they only mark Done / Pending, nothing to type"
                  style={{
                    padding: '6px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                    background: 'rgba(139,92,246,0.16)', color: C.violet, border: '1px solid rgba(139,92,246,0.4)',
                    display: 'flex', alignItems: 'center', gap: 5,
                    opacity: (sendingReq || staff.length === 0) ? 0.6 : 1,
                  }}
                >
                  <Send size={12} /> {sendingReq ? 'Sending…' : "Send Today's Auto Sheet to All"}
                </button>
              </div>
            }
          />

          {reqMsg && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, margin: '12px 18px 0', padding: '10px 14px', borderRadius: 10, fontSize: 12,
              background: reqMsg.kind === 'err' ? 'rgba(240,90,103,0.1)' : 'rgba(24,199,122,0.1)',
              border: `1px solid ${reqMsg.kind === 'err' ? 'rgba(240,90,103,0.35)' : 'rgba(24,199,122,0.35)'}`,
              color: reqMsg.kind === 'err' ? C.red : C.green,
            }}>
              {reqMsg.kind === 'err' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />} {reqMsg.text}
            </div>
          )}

          {sortedRequests.length === 0 ? (
            <ERPEmpty
              icon="📤"
              title="No sheets sent yet"
              sub="Use “Send Today's Auto Sheet to All” above for the zero-typing daily sheet — it is generated from each member's assigned work and they only mark Done / Pending. Weekly/monthly Excel sheets still go out from the Week / Month view."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {sortedRequests.map((req, i) => {
                const marks  = updates.find(u => u.sheetId === req.id) || null;
                const mTasks = marks?.tasks || [];
                const mDone  = mTasks.filter(t => t.status === 'Completed').length;
                const mHours = mTasks.reduce((t, x) => t + (parseFloat(x.hours) || 0), 0);
                const mOpen  = openMarksId === req.id;
                return (
                <div
                  key={req.id}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                    padding: '14px 18px', borderTop: i > 0 ? `1px solid ${C.border}30` : 'none',
                  }}
                >
                  <ERPAvatar name={req.staffName || 'Staff'} size={30} />
                  <div style={{ minWidth: 180 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: C.text, display: 'flex', alignItems: 'center', gap: 6 }}>
                      {req.staffName || 'Staff'}
                      {req.auto && (
                        <span style={{
                          fontSize: 8.5, fontWeight: 800, padding: '1px 7px', borderRadius: 20,
                          background: 'rgba(139,92,246,0.14)', color: C.violet, border: '1px solid rgba(139,92,246,0.35)',
                        }}>auto</span>
                      )}
                    </div>
                    <div style={{ fontSize: 10.5, color: C.muted }}>
                      {req.period === 'day' ? 'Daily auto sheet' : req.period === 'week' ? 'Weekly' : 'Monthly'} • {req.rangeLabel || `${req.rangeStart} → ${req.rangeEnd}`}
                    </div>
                  </div>

                  <span style={{
                    fontSize: 10, fontWeight: 800, padding: '3px 10px', borderRadius: 20,
                    background: `${reqStatusColor(req.status)}22`, color: reqStatusColor(req.status),
                    border: `1px solid ${reqStatusColor(req.status)}55`,
                  }}>
                    {req.status || 'Requested'}
                  </span>

                  {mTasks.length > 0 && (
                    <span style={{
                      fontSize: 10, fontWeight: 800, padding: '3px 10px', borderRadius: 20,
                      background: 'rgba(24,199,122,0.10)', color: C.green, border: '1px solid rgba(24,199,122,0.3)',
                    }}>
                      {mDone}/{mTasks.length} done{mHours > 0 ? ` • ${mHours.toFixed(1)} hrs` : ''}
                    </span>
                  )}

                  <div style={{ flex: 1 }} />

                  {req.status === 'Requested' && !marks && (
                    <span style={{ fontSize: 10.5, color: C.muted }}>Waiting for staff to mark the sheet…</span>
                  )}

                  {mTasks.length > 0 && (
                    <button
                      onClick={() => setOpenMarksId(mOpen ? null : req.id)}
                      title="See what the staff member marked"
                      style={{
                        padding: '5px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                        background: 'rgba(139,92,246,0.12)', color: C.violet, border: '1px solid rgba(139,92,246,0.35)',
                        display: 'flex', alignItems: 'center', gap: 5,
                      }}
                    >
                      {mOpen ? 'Hide marks ▲' : 'View marks ▼'}
                    </button>
                  )}

                  {req.returnedPath && (
                    <>
                      <button
                        onClick={() => downloadReturned(req)}
                        title="Download the sheet the staff member sent back"
                        style={{
                          padding: '5px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                          background: 'rgba(24,199,122,0.12)', color: C.green, border: '1px solid rgba(24,199,122,0.35)',
                          display: 'flex', alignItems: 'center', gap: 5,
                        }}
                      >
                        <Download size={12} /> Download Returned
                      </button>
                      <button
                        onClick={() => downloadReturned(req, 'import')}
                        disabled={importing}
                        title="Import the returned sheet into the daily reports"
                        style={{
                          padding: '5px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                          background: 'rgba(0,217,255,0.1)', color: C.cyan, border: `1px solid ${C.borderHi}`,
                          display: 'flex', alignItems: 'center', gap: 5, opacity: importing ? 0.6 : 1,
                        }}
                      >
                        <Upload size={12} /> Import to Reports
                      </button>
                    </>
                  )}
                  {(req.returnedPath || marks) && req.status !== 'Approved' && (
                    <button
                      onClick={() => markApproved(req)}
                      title={req.auto && marks
                        ? 'Approve the marks and close the finished work items on the assigned projects'
                        : 'Mark this return as approved'}
                      style={{
                        padding: '5px 12px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                        background: 'rgba(0,102,255,0.12)', color: C.cyan, border: `1px solid ${C.borderHi}`,
                        display: 'flex', alignItems: 'center', gap: 5,
                      }}
                    >
                      <Check size={12} /> Approve
                    </button>
                  )}

                  <button
                    onClick={() => deleteRequest(req)}
                    title="Delete this request"
                    style={{
                      padding: '5px 10px', borderRadius: 8, fontSize: 11, fontWeight: 800, cursor: 'pointer',
                      background: 'rgba(240,90,103,0.12)', color: C.red, border: '1px solid rgba(240,90,103,0.3)',
                      display: 'flex', alignItems: 'center', gap: 5,
                    }}
                  >
                    <Trash2 size={12} />
                  </button>

                  {mOpen && mTasks.length > 0 && (
                    <div style={{
                      flexBasis: '100%', marginTop: 4, padding: '10px 12px', borderRadius: 10,
                      background: 'rgba(10,24,56,0.55)', border: `1px solid ${C.border}`,
                      display: 'flex', flexDirection: 'column', gap: 6,
                    }}>
                      <div style={{ fontSize: 10, fontWeight: 800, color: C.muted, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                        What {req.staffName || 'staff'} marked
                        {marks?.arrival ? ` · ${marks.arrival} → ${marks.departure || '—'}` : ''}
                      </div>
                      {mTasks.map((t, k) => {
                        const tone = t.status === 'Completed'
                          ? { bg: 'rgba(24,199,122,0.12)', fg: C.green }
                          : t.status === 'On Hold'
                            ? { bg: 'rgba(240,90,103,0.12)', fg: C.red }
                            : { bg: 'rgba(245,185,66,0.12)', fg: C.amber };
                        return (
                          <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5 }}>
                            <span style={{ color: C.cyan, fontWeight: 700, width: 92, flexShrink: 0 }}>
                              {t.start || '—'}{t.end ? `–${t.end}` : ''}
                            </span>
                            <span style={{ flex: '1 1 220px', color: C.subtle }}>{t.description || '—'}</span>
                            <span style={{ fontSize: 9.5, fontWeight: 800, padding: '2px 8px', borderRadius: 20, background: tone.bg, color: tone.fg }}>
                              {t.status || '—'}
                            </span>
                          </div>
                        );
                      })}
                      {marks?.remarks && (
                        <div style={{ fontSize: 11, color: C.amber }}>Remarks: {marks.remarks}</div>
                      )}
                      {marks?.planTomorrow && (
                        <div style={{ fontSize: 11, color: C.violet }}>Plan for tomorrow: {marks.planTomorrow}</div>
                      )}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </ERPPanel>
      )}

      {viewMode === 'daily' && (
      <ERPPanel>
        <ERPPanelHeader
          title="Staff Daily Routine Work Reports (Official Sheets)"
          icon="📝"
          action={
            <span style={{ fontSize: 11, color: C.muted }}>
              Showing <strong style={{ color: C.cyan }}>{filtered.length}</strong> of {updates.length} reports
            </span>
          }
        />

        {filtered.length === 0 ? (
          <ERPEmpty
            icon="📝"
            title="No daily work reports found"
            sub={
              dateF || staffF !== 'All' || statusF !== 'All' || search
                ? 'No reports match your current filters. Try resetting the filters.'
                : 'Staff submit their routine work reports from the Staff Portal.'
            }
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {filtered.map((u, i) => {
              const displayName = u.name || u.staffName || 'Staff';
              const displayDate = u.date || '—';
              const displayDay = u.day || getDayName(u.date);
              const tasks = u.tasks || (u.items ? u.items.map((item, idx) => ({ no: idx + 1, start: u.startTime || '09:00', end: u.endTime || '18:00', hours: u.totalHours || '—', description: item, status: u.status || 'Completed' })) : []);

              return (
                <div
                  key={u.id}
                  style={{
                    padding: '20px',
                    borderTop: i > 0 ? `1px solid ${C.border}30` : 'none',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12
                  }}
                >
                  {/* Top Sheet Header Bar */}
                  <div style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '10px 14px', borderRadius: 8, background: 'rgba(9,32,74,0.6)',
                    border: `1px solid ${C.borderHi}`, flexWrap: 'wrap', gap: 10
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <ERPAvatar name={displayName} size={32} />
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 900, color: C.text, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span>{displayName} • {u.position || 'Software Associate'}</span>
                          {u.startingWorkSummary && (
                            <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 12, background: 'rgba(0,217,255,0.15)', color: C.cyan, border: '1px solid rgba(0,217,255,0.35)' }}>
                              📋 Briefing
                            </span>
                          )}
                          {u.audioNote && (
                            <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 12, background: 'rgba(139,92,246,0.2)', color: C.violet, border: '1px solid rgba(139,92,246,0.4)' }}>
                              🎙 Voice Note
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: C.cyan, fontWeight: 700 }}>
                          {displayDate} ({displayDay}) • {u.location || 'SMART Trincomalee'} • {u.workMode || 'On-Site'}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        onClick={() => handleSheetPdf(u)}
                        style={{
                          background: 'rgba(255,255,255,0.08)', border: `1px solid ${C.border}`,
                          borderRadius: 6, color: '#fff', padding: '4px 10px', fontSize: 11, cursor: 'pointer',
                          display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700
                        }}
                      >
                        <Printer size={12} /> Sheet PDF
                      </button>
                      <button
                        onClick={() => handleOpenEdit(u)}
                        style={{
                          background: 'rgba(0,102,255,0.12)', border: `1px solid ${C.borderHi}`,
                          borderRadius: 6, color: C.cyan, padding: '4px 10px', fontSize: 11, cursor: 'pointer',
                          display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700
                        }}
                      >
                        <Pencil size={12} /> Edit
                      </button>
                      <button
                        onClick={(e) => handleDeleteLog(u.id, e)}
                        style={{
                          background: 'rgba(240,90,103,0.12)', border: '1px solid rgba(240,90,103,0.3)',
                          borderRadius: 6, color: C.red, padding: '4px 10px', fontSize: 11, cursor: 'pointer',
                          display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700
                        }}
                      >
                        <Trash2 size={12} /> Delete
                      </button>
                    </div>
                  </div>

                  {/* Attendance Bar */}
                  <div style={{
                    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
                    gap: 8, padding: '10px 14px', borderRadius: 8, background: 'rgba(10,24,56,0.6)',
                    border: `1px solid ${C.border}`
                  }}>
                    <div>
                      <span style={{ fontSize: 9.5, color: C.muted, fontWeight: 700, display: 'block' }}>ARRIVAL</span>
                      <strong style={{ fontSize: 12, color: C.text }}>{u.arrival || u.startTime || '—'}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: 9.5, color: C.muted, fontWeight: 700, display: 'block' }}>LUNCH START</span>
                      <strong style={{ fontSize: 12, color: C.text }}>{u.lunchStart || '—'}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: 9.5, color: C.muted, fontWeight: 700, display: 'block' }}>LUNCH END</span>
                      <strong style={{ fontSize: 12, color: C.text }}>{u.lunchEnd || '—'}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: 9.5, color: C.muted, fontWeight: 700, display: 'block' }}>LUNCH DURATION</span>
                      <strong style={{ fontSize: 12, color: C.subtle }}>{u.lunchDuration || u.lunchBreak || '—'}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: 9.5, color: C.muted, fontWeight: 700, display: 'block' }}>DEPARTURE</span>
                      <strong style={{ fontSize: 12, color: C.text }}>{u.departure || u.endTime || '—'}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: 9.5, color: C.green, fontWeight: 800, display: 'block' }}>TOTAL WORK HRS</span>
                      <strong style={{ fontSize: 13, color: C.green }}>{u.totalWorkHours || u.totalHours || '—'}</strong>
                    </div>
                  </div>

                  {/* Morning Work Briefing & Audio Voice Note */}
                  {(u.startingWorkSummary || u.audioNote) && (
                    <div style={{
                      padding: '12px 14px', borderRadius: 8, background: 'rgba(139,92,246,0.08)',
                      border: '1px solid rgba(139,92,246,0.28)', display: 'flex', flexDirection: 'column', gap: 8
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 800, color: C.violet, display: 'flex', alignItems: 'center', gap: 6 }}>
                          📋 Morning Work Briefing & Audio Note
                        </span>
                        {u.audioNoteDuration && (
                          <span style={{ fontSize: 10.5, color: C.muted, fontWeight: 700 }}>
                            ⏱ {u.audioNoteDuration}
                          </span>
                        )}
                      </div>

                      {u.startingWorkSummary && (
                        <div style={{ fontSize: 12, color: C.text, lineHeight: 1.5, background: 'rgba(10,24,56,0.6)', padding: '8px 12px', borderRadius: 6, border: `1px solid ${C.border}` }}>
                          <strong style={{ color: C.cyan, fontSize: 10.5, display: 'block', marginBottom: 3, letterSpacing: '0.04em' }}>OBJECTIVE / MORNING BRIEFING:</strong>
                          {u.startingWorkSummary}
                        </div>
                      )}

                      {u.audioNote && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'rgba(10,24,56,0.5)', padding: '6px 10px', borderRadius: 6, border: `1px solid ${C.border}` }}>
                          <span style={{ fontSize: 11, color: C.violet, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 4 }}>
                            🎙 Audio Voice Note:
                          </span>
                          <audio controls src={u.audioNote} style={{ height: 32, flex: 1, minWidth: 240, maxWidth: 450 }} />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tasks Table — scrolls inside the card instead of pushing
                      the whole page wider. */}
                  <div style={{ border: `1px solid ${C.border}`, borderRadius: 8, overflowX: 'auto' }}>
                    {/* minWidth keeps the time columns readable — the wrapper
                        scrolls instead of squeezing the description to a sliver. */}
                    <table style={{ width: '100%', minWidth: 620, borderCollapse: 'collapse', fontSize: 11.5 }}>
                      <thead>
                        <tr style={{ background: 'rgba(14,35,80,0.6)', color: C.muted, textTransform: 'uppercase' }}>
                          <th style={{ padding: '6px 8px', width: 35, textAlign: 'center' }}>NO</th>
                          <th style={{ padding: '6px 8px', width: 75, textAlign: 'center' }}>START</th>
                          <th style={{ padding: '6px 8px', width: 75, textAlign: 'center' }}>END</th>
                          <th style={{ padding: '6px 8px', width: 75, textAlign: 'center' }}>HOURS</th>
                          <th style={{ padding: '6px 8px', minWidth: 220, textAlign: 'left' }}>WORK / DESCRIPTION</th>
                          <th style={{ padding: '6px 8px', width: 110, textAlign: 'center' }}>STATUS</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tasks.map((t, idx) => (
                          <tr key={idx} style={{ borderTop: `1px solid ${C.border}20` }}>
                            <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 800, color: C.muted }}>{t.no || idx + 1}</td>
                            <td style={{ padding: '6px 8px', textAlign: 'center' }}>{t.start || '—'}</td>
                            <td style={{ padding: '6px 8px', textAlign: 'center' }}>{t.end || '—'}</td>
                            <td style={{ padding: '6px 8px', textAlign: 'center', fontWeight: 700, color: C.cyan }}>
                              {t.hours || (t.start && t.end ? calculateTaskDuration(t.start, t.end) : '—')}
                            </td>
                            <td style={{ padding: '6px 8px', color: C.text, wordBreak: 'break-word', lineHeight: 1.5 }}>{t.description || '—'}</td>
                            <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                              <span style={{
                                fontSize: 9.5, fontWeight: 700, padding: '2px 8px', borderRadius: 10,
                                background: t.status === 'Completed' ? 'rgba(24,199,122,0.12)' : 'rgba(245,185,66,0.12)',
                                color: t.status === 'Completed' ? C.green : C.amber,
                                border: `1px solid ${t.status === 'Completed' ? 'rgba(24,199,122,0.3)' : 'rgba(245,185,66,0.3)'}`
                              }}>
                                {t.status || 'Completed'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Remarks */}
                  {(u.remarks || u.notes) && (
                    <div style={{
                      fontSize: 11, color: C.amber, padding: '6px 12px', borderRadius: 6,
                      background: 'rgba(245,185,66,0.06)', border: '1px solid rgba(245,185,66,0.2)'
                    }}>
                      <strong>Remarks:</strong> {u.remarks || u.notes}
                    </div>
                  )}

                  {/* Plan for Tomorrow */}
                  {u.planTomorrow && (
                    <div style={{
                      fontSize: 11, color: C.violet, padding: '6px 12px', borderRadius: 6,
                      background: 'rgba(139,92,246,0.07)', border: '1px solid rgba(139,92,246,0.25)'
                    }}>
                      <strong>Plan for Tomorrow:</strong> {u.planTomorrow}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ERPPanel>
      )}

      <WeekEndMailsPanel
        weekOf={weekStart}
        live={live}
        staffCount={staff.length}
        devPreview={!live}
      />

      {/* ── Admin Edit Modal ────────────────────────────────────── */}
      {editingLog && (
        <ERPModal
          isOpen
          title={`Edit Work Report — ${editForm.name}`}
          onClose={() => setEditingLog(null)}
          width={750}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {editError && (
              <div style={{
                padding: '9px 12px', borderRadius: 8, background: 'rgba(240,90,103,0.1)',
                border: '1px solid rgba(240,90,103,0.3)', color: C.red, fontSize: 12
              }}>
                {editError}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 4 }}>Staff Name</label>
                <input
                  type="text"
                  value={editForm.name}
                  onChange={e => setEditForm(p => ({ ...p, name: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px', color: C.text, fontSize: 12 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 4 }}>Position</label>
                <input
                  type="text"
                  value={editForm.position}
                  onChange={e => setEditForm(p => ({ ...p, position: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px', color: C.text, fontSize: 12 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 4 }}>Date</label>
                <input
                  type="date"
                  value={editForm.date}
                  onChange={e => setEditForm(p => ({ ...p, date: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px', color: C.cyan, fontSize: 12 }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 4 }}>Work Mode</label>
                <select
                  value={editForm.workMode}
                  onChange={e => setEditForm(p => ({ ...p, workMode: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px', color: C.text, fontSize: 12 }}
                >
                  {WORK_MODES.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
            </div>

            {/* Attendance inputs */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: C.subtle, marginBottom: 3 }}>Arrival</label>
                <input
                  type="time"
                  value={editForm.arrival}
                  onChange={e => setEditForm(p => ({ ...p, arrival: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '7px', color: C.text, fontSize: 12 }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: C.subtle, marginBottom: 3 }}>Lunch Start</label>
                <input
                  type="time"
                  value={editForm.lunchStart}
                  onChange={e => setEditForm(p => ({ ...p, lunchStart: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '7px', color: C.text, fontSize: 12 }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: C.subtle, marginBottom: 3 }}>Lunch End</label>
                <input
                  type="time"
                  value={editForm.lunchEnd}
                  onChange={e => setEditForm(p => ({ ...p, lunchEnd: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '7px', color: C.text, fontSize: 12 }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 10.5, fontWeight: 700, color: C.subtle, marginBottom: 3 }}>Departure</label>
                <input
                  type="time"
                  value={editForm.departure}
                  onChange={e => setEditForm(p => ({ ...p, departure: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '7px', color: C.text, fontSize: 12 }}
                />
              </div>
            </div>

            {/* Tasks list */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: C.subtle }}>Tasks Breakdown</label>
                <button
                  type="button"
                  onClick={handleAddEditTaskRow}
                  style={{
                    background: 'rgba(0,102,255,0.15)', border: `1px solid ${C.borderHi}`, borderRadius: 6,
                    color: C.cyan, padding: '3px 8px', fontSize: 10.5, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4
                  }}
                >
                  <Plus size={11} /> Add Row
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                {editForm.tasks.map((task, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: C.muted, width: 18, textAlign: 'center' }}>{idx + 1}</span>
                    <input
                      type="time"
                      value={task.start}
                      onChange={e => handleEditTaskChange(idx, 'start', e.target.value)}
                      style={{ width: 85, background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px', color: C.text, fontSize: 11 }}
                    />
                    <input
                      type="time"
                      value={task.end}
                      onChange={e => handleEditTaskChange(idx, 'end', e.target.value)}
                      style={{ width: 85, background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px', color: C.text, fontSize: 11 }}
                    />
                    <input
                      type="text"
                      value={task.description}
                      placeholder="Task description..."
                      onChange={e => handleEditTaskChange(idx, 'description', e.target.value)}
                      style={{ flex: 1, background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px 8px', color: C.text, fontSize: 11.5 }}
                    />
                    <select
                      value={task.status}
                      onChange={e => handleEditTaskChange(idx, 'status', e.target.value)}
                      style={{ width: 105, background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px', color: C.text, fontSize: 11 }}
                    >
                      {TASK_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {editForm.tasks.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveEditTaskRow(idx)}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.muted, padding: 3 }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 4 }}>Morning Work Briefing / Summary</label>
                <textarea
                  rows={2}
                  value={editForm.startingWorkSummary || ''}
                  onChange={e => setEditForm(p => ({ ...p, startingWorkSummary: e.target.value }))}
                  placeholder="Morning briefing objectives / tasks assigned on arrival..."
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px', color: C.text, fontSize: 12, resize: 'vertical' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.violet, marginBottom: 4 }}>Voice Note Recording</label>
                {editForm.audioNote ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'rgba(10,24,56,0.8)', padding: '6px 10px', borderRadius: 8, border: '1px solid rgba(139,92,246,0.3)' }}>
                    <audio controls src={editForm.audioNote} style={{ height: 32, flex: 1 }} />
                    <button
                      type="button"
                      onClick={() => setEditForm(p => ({ ...p, audioNote: '', audioNoteDuration: '' }))}
                      title="Remove voice note"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: C.red, padding: 4 }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ) : (
                  <div style={{ fontSize: 11, color: C.muted, fontStyle: 'italic', padding: '10px', background: 'rgba(10,24,56,0.4)', borderRadius: 8, border: `1px dashed ${C.border}` }}>
                    No voice note attached to this report.
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }}>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 4 }}>Remarks / Notes</label>
                <textarea
                  rows={2}
                  value={editForm.remarks}
                  onChange={e => setEditForm(p => ({ ...p, remarks: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px', color: C.text, fontSize: 12, resize: 'vertical' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.violet, marginBottom: 4 }}>Plan for Tomorrow</label>
                <textarea
                  rows={2}
                  value={editForm.planTomorrow}
                  onChange={e => setEditForm(p => ({ ...p, planTomorrow: e.target.value }))}
                  style={{ width: '100%', background: 'rgba(10,24,56,0.8)', border: '1px solid rgba(139,92,246,0.35)', borderRadius: 8, padding: '8px', color: C.text, fontSize: 12, resize: 'vertical' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
              <ERPBtn variant="secondary" onClick={() => setEditingLog(null)}>
                Cancel
              </ERPBtn>
              <ERPBtn variant="primary" disabled={savingEdit} onClick={handleSaveEdit}>
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </ERPBtn>
            </div>
          </div>
        </ERPModal>
      )}

      {/* ── Google Sheet import ─────────────────────────────────── */}
      <ERPModal isOpen={sheetOpen} onClose={() => setSheetOpen(false)} title="Import from Google Sheet" width={560}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 11.5, color: C.muted, lineHeight: 1.65 }}>
            Paste your sheet link first. Share the sheet as
            {' '}<strong style={{ color: C.subtle }}>Anyone with the link → Viewer</strong> so the ERP can read it.
            Every row needs a person name and a date; column titles can be
            “Staff Name / Date / Work Done / Remarks” — they are matched automatically.
            Pick a person in “Import rows for” to bring the sheet in one member at a time;
            a repeated staff + date updates that day instead of duplicating it.
            {' '}<strong style={{ color: C.subtle }}>One tab at a time</strong> — add <code>#gid=…</code> to the link for another tab.
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>
              Import rows for
            </label>
            <select
              value={sheetStaff}
              onChange={e => setSheetStaff(e.target.value)}
              style={{
                width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`,
                borderRadius: 8, padding: '9px 11px', color: C.text, fontSize: 12, outline: 'none', cursor: 'pointer',
              }}
            >
              <option value="All">All staff in the sheet</option>
              {staff.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>
              Google Sheet link
            </label>
            <input
              value={sheetUrl}
              onChange={e => setSheetUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              style={{
                width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`,
                borderRadius: 8, padding: '9px 11px', color: C.text, fontSize: 11.5, outline: 'none',
              }}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <ERPBtn variant="success" disabled={sheetBusy || !sheetUrl.trim()} onClick={importFromSheetLink}>
              <FileSpreadsheet size={12} /> {sheetBusy ? 'Reading…' : 'Import from link'}
            </ERPBtn>
            <ERPBtn variant="secondary" disabled={!sheetUrl.trim()} onClick={openSheetCsv}>
              <Download size={12} /> Download CSV
            </ERPBtn>
            <ERPBtn variant="ghost" onClick={() => { setSheetOpen(false); fileRef.current && fileRef.current.click(); }}>
              <Upload size={12} /> Import a downloaded file
            </ERPBtn>
          </div>

          <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 600, color: C.subtle, marginBottom: 5 }}>
              Reliable fallback — copy the cells and paste here
            </label>
            <textarea
              rows={5}
              value={sheetPaste}
              onChange={e => setSheetPaste(e.target.value)}
              placeholder="In Google Sheets: select the table → Ctrl/Cmd+C → paste here"
              style={{
                width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`,
                borderRadius: 8, padding: '9px 11px', color: C.text, fontSize: 11, resize: 'vertical',
                fontFamily: 'monospace', outline: 'none',
              }}
            />
            <ERPBtn variant="primary" style={{ marginTop: 8 }} disabled={sheetBusy || !sheetPaste.trim()} onClick={importFromPastedCells}>
              <Check size={12} /> Import pasted rows
            </ERPBtn>
          </div>

          {sheetMsg && (
            <div style={{
              fontSize: 11.5, lineHeight: 1.55, padding: '9px 12px', borderRadius: 9,
              background: sheetMsg.kind === 'err' ? 'rgba(240,90,103,0.1)' : sheetMsg.kind === 'warn' ? 'rgba(245,185,66,0.1)' : 'rgba(24,199,122,0.1)',
              border: `1px solid ${sheetMsg.kind === 'err' ? 'rgba(240,90,103,0.35)' : sheetMsg.kind === 'warn' ? 'rgba(245,185,66,0.35)' : 'rgba(24,199,122,0.35)'}`,
              color: sheetMsg.kind === 'err' ? C.red : sheetMsg.kind === 'warn' ? C.amber : C.green,
            }}>
              {sheetMsg.text}
            </div>
          )}

          <div style={{ fontSize: 10, color: C.muted, lineHeight: 1.55 }}>
            Rows whose name does not match a staff member are skipped — add that person in
            {' '}<strong style={{ color: C.subtle }}>Staff</strong> first (or check the spelling) and import again.
            Importing the same person + date twice updates the existing report instead of duplicating it.
          </div>
        </div>
      </ERPModal>

    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
//  Week end report mails — the admin's view of functions/index.js.
//
//  Sunday 23:30 the backend mails one PDF per staff member to the owner.
//  This panel is the receipt: it reads that week's `weeklyReportRuns`
//  ledger (who was mailed, who filed nothing, what failed) and can run the
//  same job now through the sendWeeklyReportsNow callable. Two steps for
//  the manual run because it really sends mail.
// ─────────────────────────────────────────────────────────────────
const TONE_COLOR = {
  green: { color: C.green, bg: 'rgba(24,199,122,0.12)', border: 'rgba(24,199,122,0.3)' },
  red:   { color: C.red,   bg: 'rgba(240,90,103,0.12)', border: 'rgba(240,90,103,0.3)' },
  amber: { color: C.amber, bg: 'rgba(245,185,66,0.12)', border: 'rgba(245,185,66,0.3)' },
  muted: { color: C.muted, bg: 'rgba(145,160,188,0.1)', border: 'rgba(145,160,188,0.3)' },
};

const ranAt = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? ''
    : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

// Dev preview rows (same role as DEV_UPDATES / DEV_STAFF above): the ledger
// is a live-Firestore collection, so without these the panel cannot be laid
// out or reviewed at all outside a real week end run. Never shown as real —
// the header carries a "dev preview" flag while isDevSession is on.
const DEV_WEEK_RUNS = [
  { id: 'd1', staffUid: 'dev-staff-001', staffName: 'Ashan Perera', staffId: 'STF-0000', status: 'Sent',
    to: 'matrixgroup.smart@gmail.com', daysLogged: 5, tasks: 14, pages: 2, trigger: 'schedule',
    fileName: 'WEEKLY-WORK-REPORT-Ashan-Perera-W45-Mon-02-Nov-2026-to-Sun-08-Nov-2026.pdf', runAt: '2026-11-08T18:00:00Z' },
  { id: 'd2', staffUid: 'dev-staff-002', staffName: 'Kavitha Raj', staffId: 'STF-0001', status: 'No reports filed',
    to: 'matrixgroup.smart@gmail.com', trigger: 'schedule', runAt: '2026-11-08T18:00:00Z' },
  { id: 'd3', staffUid: 'dev-staff-003', staffName: 'Ruwan Silva', staffId: 'STF-0002', status: 'Failed',
    to: 'matrixgroup.smart@gmail.com', trigger: 'admin', runAt: '2026-11-08T18:04:00Z',
    error: 'GMAIL_APP_PASSWORD is not set. Run: npx firebase functions:secrets:set GMAIL_APP_PASSWORD' },
];

function WeekEndMailsPanel({ weekOf, live, staffCount = 0, devPreview = false }) {
  const [runs, setRuns] = useState(devPreview ? DEV_WEEK_RUNS : []);
  const [state, setState] = useState(live ? 'loading' : 'ready');   // loading | ready | error
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);

  const load = useCallback(async () => {
    if (!live) { setRuns(DEV_WEEK_RUNS); setState('ready'); return; }
    setState('loading');
    setError('');
    try {
      setRuns(await fetchWeekRuns(weekOf));
      setState('ready');
    } catch (err) {
      setRuns([]);
      setError(mailRunProblem(err));
      setState('error');
    }
  }, [live, weekOf]);

  useEffect(() => { setArmed(false); load(); }, [load]);

  const sendNow = async () => {
    setBusy(true); setArmed(false); setError(''); setNotice('');
    try {
      const result = await emailWeekNow(weekOf);
      setNotice(describeMailRun(result));
      setRuns(await fetchWeekRuns(weekOf));
      setState('ready');
    } catch (err) {
      setError(mailRunProblem(err));
    } finally {
      setBusy(false);
    }
  };

  const summary = summariseWeekRuns(runs);
  const bounds = weekBounds(weekOf);
  const sentTo = runs.find(r => r.to)?.to || '';

  return (
    <ERPPanel>
      <ERPPanelHeader
        title="Week End Report Mails"
        icon={<Mail size={15} style={{ color: C.cyan }} />}
        action={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <ERPBtn size="sm" variant="ghost" onClick={load} disabled={busy || !live} title="Reload this week's ledger">
              <RefreshCw size={12} />
            </ERPBtn>
            {!armed
              ? <ERPBtn size="sm" variant="primary" onClick={() => setArmed(true)} disabled={!live || busy}>
                  <Send size={12} /> Email this week now
                </ERPBtn>
              : <>
                  <ERPBtn size="sm" variant="success" onClick={sendNow} disabled={busy}>
                    {busy ? <RefreshCw size={12} /> : <Mail size={12} />}
                    {busy ? 'Mailing…' : `Confirm — mail ${staffCount || 'all'} staff PDFs`}
                  </ERPBtn>
                  <ERPBtn size="sm" variant="ghost" onClick={() => setArmed(false)} disabled={busy}>Cancel</ERPBtn>
                </>}
          </div>
        }
      />

      <div style={{ padding: '14px 18px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', fontSize: 11.5 }}>
          <span style={{ fontWeight: 800, color: C.cyan }}>{periodLabelOf(weekOf)}</span>
          <span style={{ color: C.muted }}>{bounds.from} → {bounds.to}</span>
          {sentTo && <span style={{ color: C.subtle }}>to <strong>{sentTo}</strong></span>}
          <span style={{ color: C.muted }}>auto: Sunday 23:30</span>
          {devPreview && (
            <span style={{
              padding: '2px 9px', borderRadius: 20, fontSize: 9.5, fontWeight: 800,
              color: C.amber, background: 'rgba(245,185,66,0.12)', border: '1px solid rgba(245,185,66,0.3)',
            }}>sample rows — dev session</span>
          )}
        </div>

        {state === 'loading' && (
          <div style={{ fontSize: 11.5, color: C.muted }}><RefreshCw size={12} style={{ verticalAlign: -2 }} /> Reading this week's ledger…</div>
        )}

        {error && (
          <div style={{
            fontSize: 11.5, lineHeight: 1.55, padding: '9px 12px', borderRadius: 9,
            background: 'rgba(240,90,103,0.1)', border: '1px solid rgba(240,90,103,0.35)', color: C.red,
          }}>{error}</div>
        )}

        {notice && (
          <div style={{
            fontSize: 11.5, lineHeight: 1.55, padding: '9px 12px', borderRadius: 9,
            background: 'rgba(24,199,122,0.1)', border: '1px solid rgba(24,199,122,0.35)', color: C.green,
          }}>{notice}</div>
        )}

        {(state === 'ready' || state === 'error') && runs.length === 0 && !error && (
          <div style={{ fontSize: 11.5, color: C.muted }}>
            Nothing has been mailed for this week yet — {periodLabelOf(weekOf)} is waiting for Sunday 23:30,
            or press “Email this week now”.
          </div>
        )}

        {runs.length > 0 && (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[
                { label: 'Mailed', value: summary.sent, tone: 'green' },
                { label: 'Nothing filed', value: summary.empty, tone: 'amber' },
                { label: 'Failed', value: summary.failed, tone: 'red' },
                { label: 'Tasks mailed', value: summary.tasks, tone: 'muted' },
              ].map(x => {
                const t = TONE_COLOR[x.tone];
                return (
                  <span key={x.label} style={{
                    display: 'flex', alignItems: 'center', gap: 7, padding: '6px 12px', borderRadius: 9,
                    background: t.bg, border: `1px solid ${t.border}`, fontSize: 11, color: t.color, fontWeight: 800,
                  }}>
                    {x.label}
                    <strong style={{ fontSize: 13 }}>{x.value}</strong>
                  </span>
                );
              })}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {summary.rows.map((r, i) => {
                const s = runStatusOf(r);
                const t = TONE_COLOR[s.tone];
                return (
                  <div key={r.id || i} style={{
                    display: 'flex', alignItems: 'flex-start', gap: 12, padding: '10px 0', flexWrap: 'wrap',
                    borderTop: i > 0 ? `1px solid ${C.border}25` : 'none',
                  }}>
                    <div style={{ flex: '1 1 200px', minWidth: 160 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 800, color: C.text }}>{r.staffName || '—'}</div>
                      <div style={{ fontSize: 10.5, color: C.muted, marginTop: 2 }}>
                        {[r.staffId, ranAt(r.runAt) && `ran ${ranAt(r.runAt)}`, r.trigger === 'admin' ? 'manual run' : '']
                          .filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <span style={{
                      padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 800, whiteSpace: 'nowrap',
                      color: t.color, background: t.bg, border: `1px solid ${t.border}`,
                    }}>{s.label}</span>
                    <div style={{ flex: '1 1 240px', minWidth: 200, fontSize: 11, color: C.subtle }}>
                      {r.status === 'Sent'
                        ? <>
                            <Inbox size={11} style={{ verticalAlign: -2, color: C.green }} />{' '}
                            {r.daysLogged || 0} of 7 days · {r.tasks || 0} tasks · {r.pages || 1} page PDF
                            <div style={{ fontSize: 10, color: C.muted, marginTop: 2, wordBreak: 'break-all' }}>{r.fileName}</div>
                          </>
                        : r.status === 'Failed'
                          ? <span style={{ color: C.red }}>{r.error || 'The mail did not go out.'}</span>
                          : <span style={{ color: C.amber }}>No daily sheet was filed for {periodLabelOf(r.weekOf || weekOf)}.</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </ERPPanel>
  );
}
