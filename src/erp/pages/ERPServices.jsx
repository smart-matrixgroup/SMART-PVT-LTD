import React, { useState, useEffect, useRef } from 'react';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
  arrayUnion, serverTimestamp, writeBatch
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { services as defaultServices } from '../../config/services';
import { useServicesCatalog } from '../../hooks/useServicesCatalog';
import {
  ERPPanel, ERPBadge, ERPBtn, ERPModal, ERPInput,
  ERPSelect, ERPTextarea, ERPEmpty, C
} from '../components/ERPui';
import {
  Plus, Edit2, Archive, RotateCcw, Trash2, Search,
  ExternalLink, Briefcase, EyeOff, Globe
} from 'lucide-react';

const SERVICE_CATEGORIES = [
  'Software & Cloud',
  'Web & Mobile',
  'Automation & AI',
  'Digital Marketing',
  'Finance & Compliance',
  'Accounting & Audit',
  'Tax & Compliance',
  'Business & Corporate',
];

const slugify = (str) =>
  String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const EMPTY_FORM = {
  title: '',
  slug: '',
  category: 'Software & Cloud',
  subtitle: '',
  shortDesc: '',
  startingPrice: 'Custom Quotation',
  timeline: '',
  badge: '',
  overview: '',
  deliverablesText: '',
  icon: 'Code2',
};

export default function ERPServices() {
  const { isDevSession } = useAuth();
  const live = isFirebaseConfigured && !isDevSession;
  const { services: allServices, loading } = useServicesCatalog({ includeArchived: true });

  const [tab, setTab] = useState('active'); // 'active' | 'archived'
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [permDeleteTarget, setPermDeleteTarget] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const seededRef = useRef(false);

  // Seed defaultServices once into Firestore `services` if not yet seeded
  useEffect(() => {
    if (!live || seededRef.current) return;
    seededRef.current = true;
    getDoc(doc(db, 'settings', 'serviceSeeds'))
      .then(async (snap) => {
        if (snap.exists() && snap.data()?.seeded) return;
        const batch = writeBatch(db);
        defaultServices.forEach((s, idx) => {
          const ref = doc(db, 'services', s.id || s.slug);
          batch.set(ref, { ...s, archived: false, order: idx, createdAt: serverTimestamp() }, { merge: true });
        });
        batch.set(doc(db, 'settings', 'serviceSeeds'), { seeded: true, updatedAt: serverTimestamp() }, { merge: true });
        await batch.commit();
      })
      .catch((e) => console.error('seed services', e));
  }, [live]);

  const activeList = allServices.filter(s => !s.archived);
  const archivedList = allServices.filter(s => !!s.archived);
  const currentList = tab === 'active' ? activeList : archivedList;

  const categories = ['All', ...new Set(currentList.map(s => s.category).filter(Boolean))];
  const filtered = currentList.filter(s => {
    const matchCat = category === 'All' || s.category === category;
    const q = search.trim().toLowerCase();
    const matchQ = !q
      || String(s.title || '').toLowerCase().includes(q)
      || String(s.slug || '').toLowerCase().includes(q)
      || String(s.shortDesc || '').toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  const openAdd = () => {
    setEditId(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (s) => {
    setEditId(s.id || s.slug);
    setForm({
      title: s.title || '',
      slug: s.slug || '',
      category: s.category || 'Software & Cloud',
      subtitle: s.subtitle || '',
      shortDesc: s.shortDesc || '',
      startingPrice: s.startingPrice || 'Custom Quotation',
      timeline: s.timeline || '',
      badge: s.badge || '',
      overview: s.overview || '',
      deliverablesText: Array.isArray(s.deliverables) ? s.deliverables.join('\n') : '',
      icon: s.icon || 'Code2',
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleSave = async () => {
    const title = form.title.trim();
    const slug = slugify(form.slug || title);
    if (!title) { setFormError('Service title is required.'); return; }
    if (!slug) { setFormError('Valid URL slug is required.'); return; }
    setFormError('');
    setSaving(true);
    const deliverables = form.deliverablesText
      .split(/\r?\n/)
      .map(l => l.replace(/^\s*[-•*]\s*/, '').trim())
      .filter(Boolean);
    const payload = {
      title,
      slug,
      category: form.category || 'Software & Cloud',
      subtitle: form.subtitle.trim(),
      shortDesc: form.shortDesc.trim(),
      startingPrice: form.startingPrice.trim() || 'Custom Quotation',
      timeline: form.timeline.trim(),
      badge: form.badge.trim(),
      overview: form.overview.trim() || form.shortDesc.trim(),
      deliverables,
      icon: form.icon || 'Code2',
      updatedAt: serverTimestamp(),
    };
    try {
      if (live) {
        if (editId) {
          await updateDoc(doc(db, 'services', editId), payload);
        } else {
          await setDoc(doc(db, 'services', slug), {
            ...payload,
            id: slug,
            archived: false,
            order: allServices.length,
            createdAt: serverTimestamp(),
          });
        }
      }
      setModalOpen(false);
      setEditId(null);
      setForm(EMPTY_FORM);
    } catch (e) {
      setFormError(e.message || 'Could not save service.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async (s, shouldArchive) => {
    if (!live) return;
    const id = s.id || s.slug;
    setBusyId(id);
    try {
      await updateDoc(doc(db, 'services', id), {
        archived: shouldArchive,
        archivedAt: shouldArchive ? serverTimestamp() : null,
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      console.error('archive service failed', e);
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentDelete = async () => {
    if (!permDeleteTarget || !live) return;
    const id = permDeleteTarget.id || permDeleteTarget.slug;
    setBusyId(id);
    try {
      await deleteDoc(doc(db, 'services', id));
      await setDoc(doc(db, 'settings', 'serviceSeeds'), {
        seeded: true,
        deletedIds: arrayUnion(id),
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setPermDeleteTarget(null);
    } catch (e) {
      console.error('delete service failed', e);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header + Tabs */}
      <ERPPanel style={{ padding: '18px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            width: 42, height: 42, borderRadius: 12,
            background: 'linear-gradient(135deg,#0066FF,#00D9FF)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff',
          }}>
            <Briefcase size={20} />
          </div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800, color: C.text }}>Services Catalog</div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
              Active services appear live on the website &amp; QR forms; archived services stay hidden here.
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => { setTab('active'); setCategory('All'); }}
            style={{
              padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer',
              background: tab === 'active' ? 'linear-gradient(135deg,#0066FF,#1787FF)' : 'rgba(10,24,56,0.8)',
              color: tab === 'active' ? '#fff' : C.muted,
              border: tab === 'active' ? 'none' : `1px solid ${C.border}`,
              display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            <Globe size={13} /> Active ({activeList.length})
          </button>
          <button
            type="button"
            onClick={() => { setTab('archived'); setCategory('All'); }}
            style={{
              padding: '8px 14px', borderRadius: 10, fontSize: 12, fontWeight: 700, cursor: 'pointer',
              background: tab === 'archived' ? 'linear-gradient(135deg,#475569,#334155)' : 'rgba(10,24,56,0.8)',
              color: tab === 'archived' ? '#fff' : C.muted,
              border: tab === 'archived' ? 'none' : `1px solid ${C.border}`,
              display: 'flex', alignItems: 'center', gap: 6,
            }}
          >
            <Archive size={13} /> Archived ({archivedList.length})
          </button>
          <ERPBtn variant="primary" onClick={openAdd}>
            <Plus size={14} /> Add Service
          </ERPBtn>
        </div>
      </ERPPanel>

      {/* Search & Category Filter */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', width: 270 }}>
          <Search size={13} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: C.muted }} />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search services..."
            style={{
              width: '100%', background: 'rgba(10,24,56,0.8)', border: `1px solid ${C.border}`,
              borderRadius: 10, padding: '8px 14px 8px 32px', color: C.text, fontSize: 12,
              outline: 'none', boxSizing: 'border-box',
            }}
          />
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {categories.map(cat => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              style={{
                padding: '6px 13px', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer', border: 'none',
                background: category === cat ? 'linear-gradient(135deg,#0066FF,#1787FF)' : 'rgba(10,24,56,0.8)',
                color: category === cat ? '#fff' : C.muted,
              }}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Services Grid */}
      {loading ? (
        <ERPPanel style={{ padding: 40, textAlign: 'center', color: C.muted, fontSize: 12 }}>
          Loading services...
        </ERPPanel>
      ) : filtered.length === 0 ? (
        <ERPPanel>
          <ERPEmpty
            icon={tab === 'archived' ? '📦' : '🧩'}
            title={tab === 'archived' ? 'No archived services' : 'No matching services'}
            sub={tab === 'archived'
              ? 'Services you archive from the Active tab appear here and stay hidden from the website.'
              : 'Add a new service or clear your search filter.'}
          />
        </ERPPanel>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
          {filtered.map(s => {
            const id = s.id || s.slug;
            const busy = busyId === id;
            return (
              <ERPPanel key={id} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10, opacity: busy ? 0.6 : 1 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 800, color: C.text }}>{s.title}</div>
                    <div style={{ fontSize: 11, color: C.cyan, marginTop: 2 }}>{s.category}</div>
                  </div>
                  <ERPBadge
                    status={s.archived ? 'archived' : 'Paid'}
                    label={s.archived ? 'Archived' : 'Live'}
                  />
                </div>

                {s.shortDesc && (
                  <div style={{ fontSize: 11.5, color: C.subtle, lineHeight: 1.5 }}>
                    {s.shortDesc}
                  </div>
                )}

                <div style={{ fontSize: 11, color: C.muted, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span>Slug: <code style={{ color: C.subtle }}>/{s.slug}</code></span>
                  {s.startingPrice && <span>· {s.startingPrice}</span>}
                </div>

                <div style={{ display: 'flex', gap: 8, marginTop: 'auto', paddingTop: 6, flexWrap: 'wrap' }}>
                  <ERPBtn size="sm" variant="secondary" onClick={() => openEdit(s)} style={{ flex: 1, justifyContent: 'center' }}>
                    <Edit2 size={12} /> Edit
                  </ERPBtn>

                  {!s.archived ? (
                    <>
                      <a
                        href={`/services/${s.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="View on website"
                        style={{
                          padding: '6px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.06)',
                          border: `1px solid ${C.border}`, color: C.muted, display: 'flex', alignItems: 'center',
                        }}
                      >
                        <ExternalLink size={12} />
                      </a>
                      <ERPBtn
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={() => handleArchive(s, true)}
                        title="Hide from website and move to Archive"
                        style={{ flex: 1, justifyContent: 'center' }}
                      >
                        <EyeOff size={12} /> Archive
                      </ERPBtn>
                    </>
                  ) : (
                    <>
                      <ERPBtn
                        size="sm"
                        variant="success"
                        disabled={busy}
                        onClick={() => handleArchive(s, false)}
                        style={{ flex: 1, justifyContent: 'center' }}
                      >
                        <RotateCcw size={12} /> Restore
                      </ERPBtn>
                      <ERPBtn
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={() => setPermDeleteTarget(s)}
                        title="Delete permanently"
                      >
                        <Trash2 size={12} />
                      </ERPBtn>
                    </>
                  )}
                </div>
              </ERPPanel>
            );
          })}
        </div>
      )}

      {/* Add / Edit Service Modal */}
      <ERPModal isOpen={modalOpen} onClose={() => setModalOpen(false)} title={editId ? 'Edit Service' : 'Add New Service'} width={560}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {formError && (
            <div style={{ padding: '8px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', fontSize: 12 }}>
              {formError}
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <ERPInput label="Service Title *" value={form.title}
              onChange={e => {
                const title = e.target.value;
                setForm(p => ({ ...p, title, slug: editId ? p.slug : slugify(title) }));
              }}
              placeholder="e.g. Corporate Website Development" />
            <ERPInput label="URL Slug *" value={form.slug}
              onChange={e => setForm(p => ({ ...p, slug: slugify(e.target.value) }))}
              placeholder="e.g. corporate-website" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <ERPSelect label="Category" value={form.category}
              onChange={e => setForm(p => ({ ...p, category: e.target.value }))}
              options={SERVICE_CATEGORIES.map(c => ({ value: c, label: c }))} />
            <ERPInput label="Starting Price" value={form.startingPrice}
              onChange={e => setForm(p => ({ ...p, startingPrice: e.target.value }))}
              placeholder="e.g. From LKR 15,000" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <ERPInput label="Subtitle" value={form.subtitle}
              onChange={e => setForm(p => ({ ...p, subtitle: e.target.value }))}
              placeholder="Short tagline" />
            <ERPInput label="Timeline" value={form.timeline}
              onChange={e => setForm(p => ({ ...p, timeline: e.target.value }))}
              placeholder="e.g. 1 - 2 Weeks" />
          </div>
          <ERPTextarea label="Short Description" value={form.shortDesc} rows={2}
            onChange={e => setForm(p => ({ ...p, shortDesc: e.target.value }))}
            placeholder="Shown on website service cards and QR pages..." />
          <ERPTextarea label="Overview" value={form.overview} rows={2}
            onChange={e => setForm(p => ({ ...p, overview: e.target.value }))}
            placeholder="Detailed service overview..." />
          <ERPTextarea label="Deliverables (one item per line)" value={form.deliverablesText} rows={4}
            onChange={e => setForm(p => ({ ...p, deliverablesText: e.target.value }))}
            placeholder={'Responsive design\nAdmin panel\n12-month support'} />
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
            <ERPBtn variant="secondary" onClick={() => setModalOpen(false)}>Cancel</ERPBtn>
            <ERPBtn variant="primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : editId ? 'Save Changes' : 'Add Service'}
            </ERPBtn>
          </div>
        </div>
      </ERPModal>

      {/* Permanent Delete Modal (from Archived tab) */}
      <ERPModal isOpen={!!permDeleteTarget} onClose={() => setPermDeleteTarget(null)} title="Delete Permanently?" width={420}>
        {permDeleteTarget && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ fontSize: 13, color: C.subtle, lineHeight: 1.6 }}>
              Permanently delete <strong style={{ color: C.text }}>{permDeleteTarget.title}</strong>? This cannot be undone.
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <ERPBtn variant="secondary" onClick={() => setPermDeleteTarget(null)}>Cancel</ERPBtn>
              <ERPBtn variant="danger" onClick={handlePermanentDelete} disabled={!!busyId}>
                {busyId ? 'Deleting...' : 'Delete Permanently'}
              </ERPBtn>
            </div>
          </div>
        )}
      </ERPModal>
    </div>
  );
}
