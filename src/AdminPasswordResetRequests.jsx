import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock3, XCircle } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const formatDate = value => new Date(value).toLocaleString();

export default function AdminPasswordResetRequests() {
  const [requests, setRequests] = useState([]);
  const [notes, setNotes] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [unavailableTarget, setUnavailableTarget] = useState(false);
  const handledNotification = useRef('');
  const targetId = new URLSearchParams(window.location.search).get('request') || '';
  const notificationId = new URLSearchParams(window.location.search).get('notification') || '';
  const targetKey = notificationId || targetId;

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest('/admin/password-reset-requests');
      setRequests(result.requests || []);
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!targetId || loading || error || handledNotification.current === targetKey) return;
    const target = requests.find(item => item._id === targetId);
    if (!target) {
      setUnavailableTarget(true);
      return;
    }
    setUnavailableTarget(false);
    handledNotification.current = targetKey;
    requestAnimationFrame(() => document.getElementById(`password-reset-request-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    if (notificationId) markNotificationRead(notificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [targetId, targetKey, notificationId, loading, error, requests]);

  const review = async (item, decision) => {
    const verificationNote = (notes[item._id] || '').trim();
    if (verificationNote.length < 8) {
      setError('Record at least 8 characters describing how the account holder was verified.');
      return;
    }
    const verification = decision === 'Approved' ? 'Confirm that you have independently verified this account holder and approve the request?' : 'Reject this password reset request?';
    if (!window.confirm(verification)) return;
    setSavingId(item._id);
    setError('');
    setNotice('');
    try {
      const result = await apiRequest(`/admin/password-reset-requests/${item._id}`, {
        method: 'PATCH',
        body: { decision, verificationNote, expectedUpdatedAt: item.updatedAt }
      });
      setNotice(result.message);
      await load();
    } catch (requestError) {
      if (requestError.status === 409) {
        setNotes(current => ({ ...current, [item._id]: '' }));
        await load();
      }
      setError(formErrorMessage(requestError));
    } finally {
      setSavingId('');
    }
  };

  return <>
    <div className="page-heading">
      <span className="public-eyebrow">ACCOUNT SECURITY</span>
      <h2>Password Reset Requests</h2>
      <p>Verify each student or sub-warden through an approved offline process before approving. The requested password is never displayed.</p>
    </div>
    {error && <p role="alert" className="api-message error">{error}</p>}
    {notice && <p role="status" className="api-message success">{notice}</p>}
    {unavailableTarget && <p className="api-message" role="status">This password reset request is no longer pending or is unavailable.</p>}
    <section className="panel">
      {loading ? <p className="empty">Loading password reset requests…</p> :
        requests.length === 0 ? <p className="empty">No pending password reset requests.</p> :
          <div className="contact-message-list">{requests.map(item => {
            const eligible = Boolean(item.user && item.user.status === 'Approved' && item.user.isActive && !item.user.isRemoved && item.user.role === item.role);
            return <article id={`password-reset-request-${item._id}`} className={`contact-message-card ${targetId === item._id ? 'complaint-target' : ''}`} key={item._id}>
            <div className="contact-message-head">
              <div><h3>{item.user?.fullName || 'Account no longer available'}</h3><span className="pill warn">{item.role === 'warden' ? 'Sub-Warden' : 'Student'}</span></div>
              <time dateTime={item.requestedAt}><Clock3 size={14}/> {formatDate(item.requestedAt)}</time>
            </div>
            <div className="contact-message-sender">
              <b>{item.user?.registrationNumber || 'Account record unavailable'}</b>
              {item.user && <span>{item.user.email} · {item.user.phone}</span>}
            </div>
            {!eligible && <p className="api-message error">This account is not currently eligible for a password update. You may reject the request.</p>}
            <label>Identity verification method and notes (do not enter passwords or PINs)
              <textarea rows="3" maxLength="500" minLength="8" value={notes[item._id] || ''} onChange={event => setNotes(current => ({ ...current, [item._id]: event.target.value }))} placeholder="Describe the in-person or other approved verification completed."/>
            </label>
            <div className="contact-message-actions">
              <button className="btn tiny" type="button" disabled={savingId === item._id || !eligible} onClick={() => void review(item, 'Approved')}>
                <CheckCircle2 size={15}/> {savingId === item._id ? 'Saving…' : 'Approve and update password'}
              </button>
              <button className="btn danger tiny" type="button" disabled={savingId === item._id} onClick={() => void review(item, 'Rejected')}>
                <XCircle size={15}/> Reject request
              </button>
            </div>
          </article>;
          })}</div>}
    </section>
  </>;
}
