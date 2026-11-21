import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import { statusClass } from './MyProfile.jsx';
import './profile.css';

export default function AdminRegistrationNumberRequests() {
  const [requests, setRequests] = useState([]), [status, setStatus] = useState('Pending'), [page, setPage] = useState(1), [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const sequence = useRef(0), inFlight = useRef(false);
  async function load() {
    const version = ++sequence.current; setLoading(true);
    try {
      const result = await apiRequest(`/admin/registration-number-requests?status=${status}&page=${page}`);
      if (version === sequence.current) { setRequests(result.requests); setPages(Math.max(1, result.pagination.totalPages)); }
    } catch (requestError) { if (version === sequence.current) setError(formErrorMessage(requestError)); }
    finally { if (version === sequence.current) setLoading(false); }
  }
  useEffect(() => { setError(''); void load(); return () => { sequence.current++; }; }, [page, status]);
  async function decide(item, decision) {
    if (inFlight.current || !window.confirm(`${decision === 'Approved' ? 'Approve' : 'Reject'} the change from ${item.currentRegistrationNumber} to ${item.requestedRegistrationNumber} for ${item.user?.fullName || 'this account'}?`)) return;
    inFlight.current = true; setSaving(item._id); setError(''); setNotice('');
    try {
      const result = await apiRequest(`/admin/registration-number-requests/${item._id}`, { method: 'PATCH', body: { decision, expectedUpdatedAt: item.updatedAt } });
      setNotice(result.message); await load(); window.dispatchEvent(new Event('portal-notifications-refresh'));
    } catch (requestError) { setError(formErrorMessage(requestError)); if (requestError.status === 409) await load(); }
    finally { inFlight.current = false; setSaving(''); }
  }
  return <section className="panel profile-feature">
    <div className="panel-heading"><div><h3>Registration Number Change Requests</h3><p className="muted">Review identity corrections while preserving the existing account and records.</p></div><button className="btn light" disabled={loading || Boolean(saving)} onClick={() => { setError(''); void load(); }}>Refresh</button></div>
    <label className="profile-filters">Request status<select value={status} disabled={Boolean(saving)} onChange={event => { setPage(1); setStatus(event.target.value); }}>{['Pending', 'Approved', 'Rejected', 'All'].map(value => <option key={value}>{value}</option>)}</select></label>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className="api-message success" role="status">{notice}</p>}
    {loading ? <p role="status">Loading requests…</p> : requests.length === 0 ? <p className="empty">No matching registration number change requests.</p> : requests.map(item =>
      <article className="profile-request" key={item._id}>
        <div className="profile-request-heading"><h4>{item.user?.fullName || 'Account unavailable'}</h4><span className={`pill ${statusClass(item.status)}`}>{item.status}</span></div>
        <dl className="profile-info"><div><dt>User role</dt><dd>{item.role === 'warden' ? 'Sub-Warden' : 'Student'}</dd></div><div><dt>Request date</dt><dd>{new Date(item.createdAt).toLocaleString()}</dd></div><div><dt>Current registration number at request</dt><dd>{item.currentRegistrationNumber}</dd></div><div><dt>Requested registration number</dt><dd>{item.requestedRegistrationNumber}</dd></div></dl>
        <details><summary>View request details</summary><p><b>Reason for change</b><br/>{item.reason}</p>{item.reviewedAt && <p>Reviewed: {new Date(item.reviewedAt).toLocaleString()}</p>}{item.user?.registrationNumber !== item.currentRegistrationNumber && <p>Current account identifier: {item.user?.registrationNumber || 'Unavailable'}</p>}</details>
        {item.status === 'Pending' && <div className="profile-actions"><button className="btn" disabled={Boolean(saving) || !item.user} onClick={() => decide(item, 'Approved')}>{saving === item._id ? 'Processing…' : 'Approve'}</button><button className="btn light" disabled={Boolean(saving) || !item.user} onClick={() => decide(item, 'Rejected')}>Reject</button></div>}
      </article>)}
    {pages > 1 && <div className="profile-actions"><button className="btn light" disabled={page <= 1 || loading || Boolean(saving)} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="btn light" disabled={page >= pages || loading || Boolean(saving)} onClick={() => setPage(value => value + 1)}>Next</button></div>}
  </section>;
}
