import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useState } from 'react';
import { apiRequest } from './api/client.js';

export default function DashboardSummary({ role, onNavigate = () => window.location.assign('/student/messages') }) {
  const [data, setData] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState(''), [hostelType, setHostelType] = useState('all');
  useEffect(() => {
    let active = true, initialLoad = true;
    const endpoint = role === 'Admin' ? `/admin/dashboard/summary?hostelType=${hostelType}` : '/student/dashboard';
    const refresh = () => apiRequest(endpoint).then(result => { if (active) { setData(role === 'Admin' ? result.summary : result); setError(''); } }).catch(e => { if (active && initialLoad) setError(formErrorMessage(e)); }).finally(() => { if (active) { setLoading(false); initialLoad = false; } });
    setLoading(true); setError(''); void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    const refreshOnEvent = () => void refresh();
    window.addEventListener('portal-dashboard-refresh', refreshOnEvent);
    return () => { active = false; clearInterval(timer); window.removeEventListener('portal-dashboard-refresh', refreshOnEvent); };
  }, [role, hostelType]);
  if (loading) return <p className="empty">Loading live dashboard information…</p>;
  if (error) return <p className="api-message error" role="alert">{error}</p>;
  if (role === 'Admin') return <>
    <div className="page-heading"><span className="public-eyebrow">LIVE HOSTEL OPERATIONS</span><h2>Administrator Dashboard</h2><p>Registration and allocation figures from MongoDB.</p><label className="field"><span>Hostel section</span><select value={hostelType} onChange={event => setHostelType(event.target.value)}><option value="all">All Hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select></label></div>
    <div className="stats">{[
      ['Registered students', data.totalRegisteredStudents, 'Users', { role: 'student', status: 'all' }], ['Approved students', data.totalApprovedStudents, 'Users', { role: 'student', status: 'Approved' }],
      ['Registered wardens', data.totalRegisteredWardens, 'Users', { role: 'warden', status: 'all' }], ['Approved wardens', data.totalApprovedWardens, 'Users', { role: 'warden', status: 'Approved' }],
      ['Hostel rooms', data.totalRooms, 'Rooms', {}], ['Confirmed allocations', data.confirmedAllocations, 'Allocations', {}],
      ['Occupied beds', data.occupiedBeds, 'Allocations', {}], ['Available beds', data.availableBeds, 'Rooms', { availableOnly: true }],
      ['Approved without allocation', data.studentsNeedingReconciliation, 'Reconciliation', {}]
    ].map(([label, value, target, filters]) => <button type="button" className="stat stat-action" key={label} onClick={() => onNavigate(target, filters)}><span>{label}</span><strong>{Number(value || 0).toLocaleString()}</strong><small>Open live records</small></button>)}</div>
    <section className="panel"><div className="panel-heading"><div><h3>Recent confirmed allocations</h3><p className="muted">Approval creates the allocation and bed assignment together.</p></div></div>
      {!data.recentAllocations?.length ? <p className="empty">No student allocations have been confirmed.</p> : <div className="table-scroll"><table><thead><tr><th>Hostel</th><th>Student</th><th>Registration</th><th>Villa</th><th>Room</th><th>Bed</th><th>Allocated</th></tr></thead><tbody>{data.recentAllocations.map(a => <tr key={a._id}><td>{a.hostelType === 'male' ? 'Male Hostel' : a.hostelType === 'female' ? 'Female Hostel' : 'Assignment required'}</td><td>{a.student?.fullName || '—'}</td><td>{a.student?.registrationNumber || '—'}</td><td>{a.villa}{a.villa === 'Villa 5' && a.building ? ` · ${a.building}` : ''}</td><td>{a.roomId}</td><td>{a.bedNumber}</td><td>{new Date(a.allocatedAt).toLocaleString()}</td></tr>)}</tbody></table></div>}
    </section>
  </>;
  const profile = data.profile || {}, allocation = data.allocation;
  return <>
    <div className="dashboard-page-heading"><div className="page-heading"><span className="public-eyebrow">STUDENT PORTAL</span><h2>Welcome, {profile.fullName}</h2><p>{profile.registrationNumber} · {profile.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · Registration status: {profile.status}</p></div></div>
    <div className="notice"><b>Room allocation update</b><p>{data.allocationNotification}</p></div>
    {allocation && <section className="panel"><div className="panel-heading"><div><h3>Confirmed room and bed</h3><p className="muted">Your approved room preference is now a confirmed allocation.</p></div></div><div className="form-grid"><div><b>Hostel</b><p>{allocation.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'}</p></div><div><b>Villa</b><p>{allocation.villa}</p></div><div><b>Building</b><p>{allocation.villa === 'Villa 5' ? allocation.building : '—'}</p></div><div><b>Room</b><p>{allocation.roomId}</p></div><div><b>Bed</b><p>{allocation.bedNumber}</p></div><div><b>Annual hostel amount</b><p>{data.annualPaymentAmount == null ? 'Not available' : `LKR ${Number(data.annualPaymentAmount).toLocaleString()}`}</p></div></div></section>}
    {!allocation && <section className="panel"><div className="panel-heading"><div><h3>Annual hostel amount</h3><p className="muted">Available after a room and bed are confirmed.</p></div></div><p className="empty">No confirmed payment amount yet.</p></section>}
  </>;
}
