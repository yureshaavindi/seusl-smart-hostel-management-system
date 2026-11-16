import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useState } from 'react';
import { apiRequest } from './api/client.js';

const cards = [
  ['registeredStudents', 'Registered students', 'Students', {}],
  ['approvedStudents', 'Approved students', 'Students', {}],
  ['pendingRegistrations', 'Pending registrations', 'Students', { pendingOnly: true }],
  ['allocatedStudents', 'Allocated students', 'Students', { allocatedOnly: true }],
  ['occupiedBeds', 'Occupied beds', 'Students', { allocatedOnly: true }],
  ['availableBeds', 'Available beds', 'Rooms', { availableOnly: true }],
  ['maintenanceComplaints', 'Open complaints', 'Complaints', {}]
];

export default function WardenOverview({ onNavigate }) {
  const [summary, setSummary] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  useEffect(() => { let active = true, initialLoad = true; const refresh = () => apiRequest('/warden/dashboard/summary').then(result => { if (active) { setSummary(result.summary); setError(''); } }).catch(e => { if (active && initialLoad) setError(formErrorMessage(e)); }).finally(() => { if (active) { setLoading(false); initialLoad = false; } }); void refresh(); const timer = setInterval(() => void refresh(), 15000); return () => { active = false; clearInterval(timer); }; }, []);
  if (loading) return <p className="empty">Loading your assigned hostel overview…</p>;
  if (error) return <p role="alert" className="api-message error">{error}</p>;
  return <><div className="dashboard-page-heading"><div className="page-heading"><span className="public-eyebrow">WARDEN OPERATIONS</span><h2>{summary.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · {summary.villa}</h2><p>Live figures limited by the backend to your assigned hostel and villa. Warden room: {summary.wardenRoomNumber || 'Not assigned'}.</p></div></div>
    <div className="stats">{cards.map(([key, label, target, filters]) => <button type="button" className="stat stat-action" key={key} onClick={() => onNavigate(target, filters)}><span>{label}</span><strong>{Number(summary[key] || 0).toLocaleString()}</strong><small>Open list</small></button>)}</div>
    <section className="panel"><div className="panel-heading"><div><h3>Assigned villa capacity</h3><p className="muted">Room occupancy and availability from MongoDB.</p></div></div><div className="stats compact-stats"><div className="stat"><span>Total rooms</span><strong>{summary.totalRooms}</strong></div><div className="stat"><span>Total beds</span><strong>{summary.totalBeds}</strong></div></div></section>
  </>;
}
