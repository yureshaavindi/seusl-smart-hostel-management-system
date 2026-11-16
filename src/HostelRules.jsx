import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const categories = ['Safety', 'Conduct', 'Facilities', 'Cleanliness', 'Visitors', 'Other'];
const villas = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const emptyForm = { title: '', description: '', category: 'Conduct', hostelType: '', villa: '', published: true, important: false };
const dateLabel = value => value ? new Date(value).toLocaleString() : '—';

export default function HostelRules({ role, user }) {
  const [rules, setRules] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const handledNotification = useRef('');
  const admin = role === 'Admin';
  const warden = role === 'Warden';

  const load = async () => {
    setError('');
    try {
      const { rules: rows } = await apiRequest('/hostel-rules');
      setRules(rows);
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const targetId = new URLSearchParams(window.location.search).get('rule') || '';
  const notificationId = new URLSearchParams(window.location.search).get('notification') || '';
  useEffect(() => {
    if (!loading && targetId) {
      if (rules.some(rule => rule._id === targetId)) {
        requestAnimationFrame(() => document.getElementById(`hostel-rule-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      }
    } 
  }, [loading, rules, targetId]);
  useEffect(() => {
    if (loading || !targetId || !notificationId || handledNotification.current === notificationId ||
        !rules.some(rule => rule._id === targetId)) return;
    handledNotification.current = notificationId;
    markNotificationRead(notificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [loading, rules, targetId, notificationId]);

  const startCreate = () => {
    setEditingId('');
    setForm({ ...emptyForm, ...(warden ? { hostelType: user?.hostelType || '', villa: user?.assignedVilla || '' } : {}) });
    setShowForm(true);
  };
  const startEdit = rule => {
    setEditingId(rule._id);
    setForm({ title: rule.title, description: rule.description, category: rule.category, hostelType: rule.hostelType || '', villa: rule.villa || '', published: rule.published, important: rule.important });
    setShowForm(true);
  };
  const save = async event => {
    event.preventDefault();
    setSaving(true); setError(''); setNotice('');
    const body = {
      title: form.title, description: form.description, category: form.category,
      ...(admin ? { hostelType: form.hostelType || null, villa: form.villa || null, published: form.published, important: form.important } : {})
    };
    try {
      await apiRequest(editingId ? `/hostel-rules/${editingId}` : '/hostel-rules', { method: editingId ? 'PATCH' : 'POST', body });
      setShowForm(false); setEditingId(''); setForm(emptyForm);
      await load();
      window.dispatchEvent(new Event('portal-notifications-refresh'));
      setNotice(editingId ? 'Hostel rule updated.' : 'Hostel rule added.');
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setSaving(false); }
  };
  const remove = async rule => {
    if (!window.confirm(`Delete the rule “${rule.title}”?`)) return;
    setError(''); setNotice('');
    try {
      await apiRequest(`/hostel-rules/${rule._id}`, { method: 'DELETE' });
      setRules(rows => rows.filter(item => item._id !== rule._id));
      window.dispatchEvent(new Event('portal-notifications-refresh'));
      setNotice('Hostel rule deleted.');
      if (editingId === rule._id) setShowForm(false);
    } catch (requestError) { setError(formErrorMessage(requestError)); }
  };

  return <section className="panel hostel-rules-page">
    <div className="panel-heading"><div><h3>Hostel Rules</h3><p className="muted">{admin ? 'Manage rules and their publication scope.' : warden ? `Applicable rules for ${user?.assignedVilla || 'your assigned villa'}.` : 'Published rules for your assigned hostel and villa.'}</p></div>{(admin || warden) && <button className="btn" type="button" onClick={startCreate}><Plus size={16}/> Add rule</button>}</div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className="api-message success" role="status">{notice}</p>}
    {targetId && !loading && !rules.some(rule => rule._id === targetId) && <p className="api-message" role="status">This hostel rule is no longer available or is not applicable to your account.</p>}
    {showForm && <ValidatedForm className="panel hostel-rule-form" onSubmit={save}>
      <h4>{editingId ? 'Edit hostel rule' : 'Add hostel rule'}</h4>
      <div className="form-grid">
        <label>Rule title<input required minLength="3" maxLength="150" value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))}/></label>
        <label>Category<select value={form.category} onChange={event => setForm(current => ({ ...current, category: event.target.value }))}>{categories.map(item => <option key={item}>{item}</option>)}</select></label>
        <label className="full-width">Description<textarea required minLength="5" maxLength="3000" rows="4" value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))}/></label>
        {admin && <>
          <label>Applicable hostel<select value={form.hostelType} onChange={event => setForm(current => ({ ...current, hostelType: event.target.value, villa: '' }))}><option value="">All hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select></label>
          <label>Applicable villa<select disabled={!form.hostelType} value={form.villa} onChange={event => setForm(current => ({ ...current, villa: event.target.value }))}><option value="">All villas</option>{villas.map(villa => <option key={villa}>{villa}</option>)}</select></label>
          <label className="checkbox-field"><input type="checkbox" checked={form.published} onChange={event => setForm(current => ({ ...current, published: event.target.checked }))}/> Published</label>
          <label className="checkbox-field"><input type="checkbox" checked={form.important} onChange={event => setForm(current => ({ ...current, important: event.target.checked }))}/> Important rule (notify students when changed)</label>
        </>}
      </div>
      <div className="actions"><button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save rule'}</button><button className="btn light" type="button" disabled={saving} onClick={() => { setShowForm(false); setEditingId(''); }}>Cancel</button></div>
    </ValidatedForm>}
    {loading ? <p className="empty">Loading hostel rules…</p> : !rules.length ? <p className="empty">No applicable hostel rules are available.</p> : <div className="hostel-rule-list">{rules.map(rule => {
      const ownerId = String(rule.createdBy?._id || rule.createdBy);
      const owns = ownerId === String(user?.id || user?._id);
      const canManage = admin || (warden && owns && rule.hostelType === user?.hostelType && rule.villa === user?.assignedVilla);
      const scope = [rule.hostelType ? (rule.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel') : 'All hostels', rule.villa || 'All villas'].join(' · ');
      return <article id={`hostel-rule-${rule._id}`} className={`hostel-rule-card ${targetId === rule._id ? 'complaint-target' : ''}`} key={rule._id}>
        <div className="hostel-rule-heading"><span className="contact-icon"><BookOpen size={19}/></span><div><span className="public-eyebrow">{rule.category}{rule.important ? ' · IMPORTANT' : ''}</span><h4>{rule.title}</h4></div><span className={`pill ${rule.published ? 'good' : 'neutral'}`}>{rule.published ? 'Published' : 'Unpublished'}</span></div>
        <p>{rule.description}</p><div className="hostel-rule-meta"><span>{scope}</span><span>By {rule.createdBy?.fullName || 'Hostel staff'}</span><span>Created {dateLabel(rule.createdAt)}</span><span>Updated {dateLabel(rule.updatedAt)}</span></div>
        {canManage && <div className="actions">{<button className="btn tiny light" type="button" onClick={() => startEdit(rule)}><Pencil size={14}/> Edit</button>}<button className="btn tiny danger" type="button" onClick={() => void remove(rule)}><Trash2 size={14}/> Delete</button></div>}
      </article>;
    })}</div>}
  </section>;
}
