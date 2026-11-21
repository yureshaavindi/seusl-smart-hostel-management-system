import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const emptyForm = {
  title: '', content: '', targetAudience: 'all', hostelType: '', villa: ''
};
const villas = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const dateLabel = value => new Date(value).toLocaleString();

export default function Announcements({ role, user }) {
  const [announcements, setAnnouncements] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const handledNotification = useRef('');
  const admin = role === 'Admin';
  const warden = role === 'Warden';
  const canCreate = admin || warden;

  const load = async () => {
    setError('');
    try {
      const { announcements: rows } = await apiRequest('/announcements');
      setAnnouncements(rows);
      return rows;
    } catch (requestError) {
      setError(formErrorMessage(requestError));
      return null;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const announcementId = params.get('announcement');
    const notificationId = params.get('notification');
    if (!announcementId) return;
    setSelectedId(announcementId);
    if (loading || error) return;
    const exists = announcements.some(item => item._id === announcementId);
    setUnavailable(!exists);
    if (exists) {
      document.getElementById(`announcement-${announcementId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (notificationId && handledNotification.current !== notificationId) {
        handledNotification.current = notificationId;
        markNotificationRead(notificationId).catch(requestError => setError(formErrorMessage(requestError)));
      }
    }
  }, [announcements, error, loading]);

  const setField = (key, value) => setForm(current => ({ ...current, [key]: value }));
  const startCreate = () => {
    setEditingId('');
    setForm({ ...emptyForm, targetAudience: warden ? 'students' : 'all' });
    setShowForm(true);
  };
  const startEdit = announcement => {
    setEditingId(announcement._id);
    setForm({
      title: announcement.title,
      content: announcement.content,
      targetAudience: announcement.targetAudience,
      hostelType: announcement.hostelType || '',
      villa: announcement.villa || ''
    });
    setShowForm(true);
  };
  const cancelForm = () => { setShowForm(false); setEditingId(''); setForm(emptyForm); };

  const save = async event => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    const payload = {
      title: form.title,
      content: form.content,
      targetAudience: warden ? 'students' : form.targetAudience,
      ...(warden ? {} : {
        ...(form.hostelType ? { hostelType: form.hostelType } : {}),
        ...(form.villa ? { villa: form.villa } : {})
      })
    };
    try {
      await apiRequest(editingId ? `/announcements/${editingId}` : '/announcements', {
        method: editingId ? 'PATCH' : 'POST',
        body: payload
      });
      window.dispatchEvent(new Event('portal-notifications-refresh'));
      cancelForm();
      await load();
      setNotice(editingId ? 'Announcement updated.' : 'Announcement published.');
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const remove = async announcement => {
    if (!window.confirm(`Delete “${announcement.title}”?`)) return;
    setError('');
    setNotice('');
    try {
      await apiRequest(`/announcements/${announcement._id}`, { method: 'DELETE' });
      setAnnouncements(current => current.filter(item => item._id !== announcement._id));
      window.dispatchEvent(new Event('portal-notifications-refresh'));
      setNotice('Announcement deleted.');
      if (selectedId === announcement._id) setUnavailable(true);
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    }
  };

  const sortedAnnouncements = useMemo(() => announcements, [announcements]);
  return <div className="announcements-page">
    <div className="messages-heading"><div className="page-heading"><span className="public-eyebrow">HOSTEL UPDATES</span><h2>Announcements</h2><p>Stay informed about hostel notices, facilities and accommodation updates.</p></div></div>
    <div className="section-intro"><p>{admin ? 'Manage announcements for students and wardens.' : warden ? `Announcements relevant to ${user?.assignedVilla || 'your assigned villa'}.` : 'Read the latest hostel announcements.'}</p>{canCreate && <button className="btn" type="button" onClick={startCreate}><Plus size={16}/> Add Announcement</button>}</div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className="api-message success" role="status">{notice}</p>}
    {unavailable && <p className="api-message" role="status">This announcement is no longer available. It may have been deleted or is outside your access.</p>}
    {showForm && <ValidatedForm className="panel announcement-form" onSubmit={save}>
      <div className="panel-heading"><div><h3>{editingId ? 'Edit announcement' : 'New announcement'}</h3><p className="muted">{warden ? `Visible to students in ${user?.assignedVilla || 'your assigned villa'}.` : 'Choose the intended audience and optional hostel scope.'}</p></div></div>
      <label>Title<input required minLength="3" maxLength="150" value={form.title} onChange={event => setField('title', event.target.value)}/></label>
      <label>Content<textarea required maxLength="5000" rows="5" value={form.content} onChange={event => setField('content', event.target.value)}/></label>
      {admin && <div className="form-grid">
        <label>Target audience<select value={form.targetAudience} onChange={event => setField('targetAudience', event.target.value)}><option value="all">Students and wardens</option><option value="students">Students</option><option value="wardens">Wardens</option></select></label>
        <label>Hostel scope<select value={form.hostelType} onChange={event => { setField('hostelType', event.target.value); setField('villa', ''); }}><option value="">All hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select></label>
        <label>Villa scope<select value={form.villa} disabled={!form.hostelType} onChange={event => setField('villa', event.target.value)}><option value="">All villas</option>{villas.map(villa => <option key={villa}>{villa}</option>)}</select></label>
      </div>}
      <div className="actions"><button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Publish announcement'}</button><button className="btn light" type="button" onClick={cancelForm}>Cancel</button></div>
    </ValidatedForm>}
    {loading ? <p className="empty">Loading announcements…</p> : sortedAnnouncements.length === 0 ? <p className="empty">No announcements are available.</p> : <div className="announcement-grid">
      {sortedAnnouncements.map(announcement => {
        const owns = String(announcement.author?._id || announcement.author) === String(user?.id || user?._id);
        const canDelete = admin || (warden && owns);
        const audience = announcement.targetAudience === 'all' ? 'Students and wardens' : announcement.targetAudience === 'students' ? 'Students' : 'Wardens';
        const scope = [audience, announcement.hostelType ? (announcement.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel') : '', announcement.villa || ''].filter(Boolean).join(' · ');
        return <article id={`announcement-${announcement._id}`} className={`announcement ${selectedId === announcement._id ? 'announcement-target' : ''}`} key={announcement._id}>
          <div className="announcement-head"><span className="news-icon"><Bell size={19}/></span><time className="muted">{dateLabel(announcement.createdAt)}</time></div>
          <h3>{announcement.title}</h3><p>{announcement.content}</p>
          <div className="announcement-details"><span className="tag">{scope}</span><span className="muted">By {announcement.author?.fullName || 'Hostel staff'} · {announcement.authorRole}</span></div>
          {(admin || canDelete) && <div className="announcement-footer">
            {admin && <button className="btn tiny light" type="button" onClick={() => startEdit(announcement)}><Pencil size={14}/> Edit</button>}
            {canDelete && <button className="btn tiny danger" type="button" onClick={() => void remove(announcement)}><Trash2 size={14}/> Delete</button>}
          </div>}
        </article>;
      })}
    </div>}
  </div>;
}
