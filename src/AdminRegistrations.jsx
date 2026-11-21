import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

export default function AdminRegistrations() {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('Pending Approval');
  const [role, setRole] = useState('all');
  const [hostelType, setHostelType] = useState('all');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [roomPreferenceLink, setRoomPreferenceLink] = useState(false);
  const handledNotification = useRef('');
  const targetId = new URLSearchParams(window.location.search).get('registration') || '';
  const notificationId = new URLSearchParams(window.location.search).get('notification') || '';

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ status, search });
      if (targetId) params.set('id', targetId);
      if (role !== 'all') params.set('role', role);
      if (hostelType !== 'all') params.set('hostelType', hostelType);
      const data = await apiRequest(`/admin/registrations?${params}`);
      setRows(data.registrations || []);
    } catch (e) { setError(formErrorMessage(e)); }
    finally { if (!quiet) setLoading(false); }
  };
  useEffect(() => { void load(); const timer = setInterval(() => void load(true), 15000); return () => clearInterval(timer); }, [status, role, hostelType, search]);
  useEffect(() => {
    if (!loading && targetId && rows.some(row => row._id === targetId)) requestAnimationFrame(() => document.getElementById(`registration-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    if (loading || error || !targetId || !notificationId || handledNotification.current === notificationId || !rows.some(row => row._id === targetId)) return;
    handledNotification.current = notificationId;
    markNotificationRead(notificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [loading, rows, targetId, notificationId, error]);

  const review = async (row, nextStatus) => {
    setSaving(row._id); setError(''); setNotice(''); setRoomPreferenceLink(false);
    try {
      const result = await apiRequest(`/admin/registrations/${row._id}/review`, { method: 'PATCH', body: { status: nextStatus } });
      setNotice(result.allocation ? `${row.fullName} approved and allocated to ${result.allocation.villa}, ${result.allocation.roomId}, bed ${result.allocation.bedNumber}.` : `${row.fullName} was ${nextStatus.toLowerCase()}.`);
      await load();
      window.dispatchEvent(new Event('portal-dashboard-refresh'));
      window.dispatchEvent(new Event('portal-notifications-refresh'));
    } catch (e) { await load(); setError(formErrorMessage(e)); setRoomPreferenceLink(e.code === 'ROOM_REVIEW_REQUIRED' || e.code === 'ROOM_UNAVAILABLE'); }
    finally { setSaving(''); }
  };

  const reconsider = async row => {
    setSaving(row._id); setError(''); setNotice('');
    try {
      const result = await apiRequest(`/admin/registrations/${row._id}/reconsider`, { method: 'PATCH', body: {} });
      setNotice(`${row.fullName} was restored to Pending Approval. The saved room preference must pass availability checks during approval.`);
      setStatus('Pending Approval');
      setRole('student');
      setHostelType(row.hostelType || 'all');
      await load();
      window.dispatchEvent(new Event('portal-dashboard-refresh'));
      window.dispatchEvent(new Event('portal-notifications-refresh'));
    } catch (e) { setError(formErrorMessage(e)); }
    finally { setSaving(''); }
  };

  return <section className="panel">
    <div className="panel-heading"><div><h3>Registration approvals</h3><p className="muted">Student and Sub-Warden requests stored in MongoDB.</p></div><span className="muted">{rows.length} records</span></div>
    <div className="toolbar admin-reg-filters">
      <select value={status} onChange={e=>setStatus(e.target.value)} aria-label="Filter by approval status"><option>Pending Approval</option><option>Approved</option><option>Rejected</option><option>Suspended</option><option value="all">All statuses</option></select>
      <select value={role} onChange={e=>setRole(e.target.value)} aria-label="Filter by role"><option value="all">Students and wardens</option><option value="student">Students</option><option value="warden">Sub-Wardens</option></select>
      <select value={hostelType} onChange={e=>setHostelType(e.target.value)} aria-label="Filter by hostel"><option value="all">All Hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select>
      <ValidatedForm className="search" onSubmit={e=>{e.preventDefault();setSearch(query.trim())}}><Search size={16}/><input placeholder="Search name or registration number" value={query} onChange={e=>setQuery(e.target.value)}/><button className="link" type="submit">Search</button></ValidatedForm>
    </div>
    {error&&<p className="api-message error" role="alert">{error}{roomPreferenceLink&&<> The student can securely update their pending room preference at <a href="/registration-preference">the room preference page</a>.</>}</p>}{notice&&<p className="api-message success" role="status">{notice}</p>}
    {targetId&&!loading&&rows.length===0&&<p className="api-message" role="status">This registration is no longer available or you do not have permission to access it.</p>}
    {loading?<p className="empty">Loading registration requests…</p>:rows.length===0?<p className="empty">No registrations match these filters.</p>:<div className="table-scroll"><table><thead><tr><th>Applicant</th><th>Registration</th><th>Hostel</th><th>Role</th><th>Villa / room preference</th><th>Status</th><th>Submitted</th><th>Reviewed</th><th>Action</th></tr></thead><tbody>{rows.map(row=><tr id={`registration-${row._id}`} className={targetId===row._id?'complaint-target':''} key={row._id}><td><b>{row.fullName}</b><small className="subcell">{row.email} · {row.phone}</small><small className="subcell">{row.address}</small></td><td>{row.registrationNumber}<small className="subcell">{row.gender}</small></td><td>{row.hostelType==='male'?'Male Hostel':row.hostelType==='female'?'Female Hostel':'Assignment required'}</td><td>{row.role==='warden'?'Sub-Warden':'Student'}</td><td>{row.role==='warden'?row.assignedVilla:`${row.studentRegistration?.preferredVilla||'—'} · ${row.studentRegistration?.preferredRoom||'—'}`}</td><td><span className={`pill ${row.status==='Approved'?'good':row.status==='Rejected'?'bad':'warn'}`}>{row.status}</span>{row.allocationReviewStatus==='Review Required'&&<small className="subcell"><b>Room unavailable — review required.</b> {row.allocationReviewReason}</small>}{row.rejectionReason&&<small className="subcell">{row.rejectionReason}</small>}</td><td>{new Date(row.createdAt).toLocaleDateString()}</td><td>{row.reviewedAt?`${new Date(row.reviewedAt).toLocaleDateString()} · ${row.reviewedBy?.fullName||'Admin'}`:'—'}</td><td>{row.status==='Pending Approval'?<div className="actions"><button className="btn tiny" disabled={saving===row._id} onClick={()=>review(row,'Approved')}><Check size={13}/> {row.role==='student'?'Approve & allocate':'Approve'}</button><button className="btn tiny outline" disabled={saving===row._id} onClick={()=>review(row,'Rejected')}><X size={13}/> Reject</button></div>:row.status==='Rejected'&&row.role==='student'?<button className="btn tiny outline" disabled={saving===row._id} onClick={()=>void reconsider(row)}>Reconsider</button>:'—'}</td></tr>)}</tbody></table></div>}
  </section>;
}
