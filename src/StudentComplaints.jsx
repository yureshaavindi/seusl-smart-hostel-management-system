import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';
import './complaintEvidence.css';

export default function StudentComplaints() {
  const [complaints, setComplaints] = useState([]), [category, setCategory] = useState('Electricity'), [subject, setSubject] = useState(''), [description, setDescription] = useState(''), [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [photo, setPhoto] = useState(null);
  const [aiOptIn, setAiOptIn] = useState(false);
  const photoInput = useRef(null);
  const targetComplaintId = new URLSearchParams(window.location.search).get('complaint') || '';
  const targetNotificationId = new URLSearchParams(window.location.search).get('notification') || '';
  const handledNotification = useRef('');
  const submissionKey = useRef(null);
  const loadSequence = useRef(0);
  const load = async (quiet = false) => {
    const sequence = ++loadSequence.current;
    if (!quiet) setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (targetComplaintId) params.set('complaint', targetComplaintId);
      const result = await apiRequest(`/student/complaints${params.size ? `?${params}` : ''}`);
      if (sequence === loadSequence.current) setComplaints(result.complaints || []);
    } catch (requestError) {
      if (sequence === loadSequence.current) setError(formErrorMessage(requestError));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  };
  useEffect(() => { void load(); const timer = setInterval(() => void load(true), 15000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (!targetComplaintId || loading) return;
    requestAnimationFrame(() => document.getElementById(`complaint-${targetComplaintId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [targetComplaintId, loading, complaints]);
  useEffect(() => {
    if (!targetComplaintId || !targetNotificationId || loading || error || handledNotification.current === targetNotificationId) return;
    if (!complaints.some(item => item._id === targetComplaintId)) return;
    handledNotification.current = targetNotificationId;
    markNotificationRead(targetNotificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [complaints, error, loading, targetComplaintId, targetNotificationId]);
  const submit = async event => {
    event.preventDefault();
    setError(''); setNotice('');
    if (photo && (photo.size === 0 || photo.size > 3 * 1024 * 1024)) {
      setError('Choose a non-empty photo of 3 MB or smaller.');
      return;
    }
    setSaving(true);
    const payload = { category, subject: subject.trim(), description: description.trim(), aiOptIn };
    const fingerprint = JSON.stringify(payload);
    if (!submissionKey.current || submissionKey.current.fingerprint !== fingerprint || submissionKey.current.photo !== photo) {
      submissionKey.current = { fingerprint, photo, key: crypto.randomUUID() };
    }
    let body = payload;
    if (photo) {
      body = new FormData();
      for (const [field, value] of Object.entries(payload)) body.append(field, value);
      body.append('photo', photo);
    }
    try {
      await apiRequest('/student/complaints', {
        method: 'POST',
        headers: { 'Idempotency-Key': submissionKey.current.key },
        body
      });
      submissionKey.current = null;
      setNotice('Your complaint was submitted and saved.');
      setSubject(''); setDescription(''); setPhoto(null); setAiOptIn(false);
      if (photoInput.current) photoInput.current.value = '';
      window.dispatchEvent(new Event('portal-notifications-refresh'));
      await load();
    } catch (e) {
      setError(formErrorMessage(e));
    } finally { setSaving(false); }
  };
  return <>{targetComplaintId && !loading && !complaints.some(item => item._id === targetComplaintId) && <p className="api-message" role="status">This complaint is no longer available or is not in your account.</p>}<section className="panel"><div className="panel-heading"><div><h3>Report a maintenance issue</h3><p className="muted">Your complaint is linked to your active room allocation. Student and room details are retrieved securely from your account.</p></div></div><ValidatedForm className="form-grid" onSubmit={submit}><label className="field"><span>Category</span><select disabled={saving} value={category} onChange={event => setCategory(event.target.value)}>{['Electricity', 'Water / Plumbing', 'Furniture', 'Washroom / Toilet', 'Cleaning', 'Other'].map(item => <option key={item}>{item}</option>)}</select></label><label className="field"><span>Subject</span><input disabled={saving} required minLength={3} maxLength={150} value={subject} onChange={event => setSubject(event.target.value)}/></label><label className="field full-width"><span>Description</span><textarea disabled={saving} required minLength={5} maxLength={1500} value={description} onChange={event => setDescription(event.target.value)}/></label>
      <label className="field full-width"><span>Damage photo (optional)</span>
        <input type="file" ref={photoInput} accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={event => setPhoto(event.target.files[0] || null)} />
        <small className="muted">One JPEG, PNG, or WebP up to 3 MB. Keep faces and personal details out of the photo.</small>
      </label>
      <label className="complaint-ai-consent full-width">
        <input type="checkbox" checked={aiOptIn} disabled={saving} onChange={event => setAiOptIn(event.target.checked)} />
        <span>Request AI analysis for staff review. This shares the subject, description, and any attached photo with the AI provider.</span>
      </label>{error && <p role="alert" className="api-message error">{error}</p>}{notice && <p role="status" className="api-message success">{notice}</p>}<button className="btn" type="submit" disabled={saving}>{saving ? 'Submitting…' : 'Submit complaint'}</button></ValidatedForm></section><section className="panel"><div className="panel-heading"><div><h3>My complaints</h3><p className="muted">Track actions and resolutions from your assigned hostel staff.</p></div></div>{loading ? <p className="empty">Loading complaints…</p> : !complaints.length ? <p className="empty">No maintenance complaints have been submitted.</p> : <div className="table-scroll"><table><thead><tr><th>Complaint</th><th>Category</th><th>Submitted</th><th>Status</th><th>Latest action</th><th>Resolution</th><th>Updated</th></tr></thead><tbody>{complaints.map(item => <tr id={`complaint-${item._id}`} className={targetComplaintId === item._id ? 'complaint-target' : ''} key={item._id}><td><b>{item.subject}</b><small className="subcell">#{item._id.slice(-6)} · {item.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · {item.villa} · {item.roomNumber || item.roomId}</small>{item.hasPhoto && <a className="complaint-photo-link" href={`/api/complaints/${item._id}/photo`} target="_blank" rel="noopener noreferrer">View attached photo</a>}</td><td>{item.category}</td><td>{new Date(item.createdAt).toLocaleString()}</td><td><span className={`message-read-badge ${item.status === 'Resolved' ? 'read' : 'unread'}`}>{item.status}</span></td><td>{item.actionNote || '—'}</td><td>{item.resolutionNote || '—'}</td><td>{new Date(item.updatedAt).toLocaleString()}</td></tr>)}</tbody></table></div>}</section></>;
}
