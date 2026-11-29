import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';
import ComplaintEvidence from './ComplaintEvidence.jsx';

const categories = ['Electricity', 'Water / Plumbing', 'Furniture', 'Washroom / Toilet', 'Cleaning', 'Other'];
const statuses = ['Pending', 'In Progress', 'Resolved'];
const dateLabel = value => value ? new Date(value).toLocaleString() : '—';

export default function MaintenanceComplaints({ role }) {
  const [status, setStatus] = useState('all');
  const [hostelType, setHostelType] = useState('all');
  const [villa, setVilla] = useState('all');
  const [category, setCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ complaints: [], pagination: {} });
  const [selectedId, setSelectedId] = useState(new URLSearchParams(window.location.search).get('complaint') || '');
  const [formById, setFormById] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const handledNotification = useRef('');
  const loadSequence = useRef(0);
  const isWarden = role === 'Warden';
  const targetComplaintId = new URLSearchParams(window.location.search).get('complaint') || '';
  const targetNotificationId = new URLSearchParams(window.location.search).get('notification') || '';

  const load = async (quiet = false) => {
    const sequence = ++loadSequence.current;
    if (!quiet) setLoading(true);
    setError('');
    const params = new URLSearchParams({ status, page: String(page), limit: '25' });
    if (targetComplaintId) params.set('complaint', targetComplaintId);
    if (category !== 'all') params.set('category', category);
    if (!isWarden && hostelType !== 'all') params.set('hostelType', hostelType);
    if (!isWarden && villa !== 'all') params.set('villa', villa);
    try {
      const result = await apiRequest(`/${isWarden ? 'warden' : 'admin'}/complaints?${params}`);
      if (sequence === loadSequence.current) setData(result);
    } catch (requestError) {
      if (sequence === loadSequence.current) setError(formErrorMessage(requestError));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(true), 15000);
    return () => clearInterval(timer);
  }, [status, hostelType, villa, category, page, role]);

  const complaints = data.complaints || [];
  const pagination = data.pagination || {};
  const selected = complaints.find(item => item._id === selectedId);

  useEffect(() => {
    if (!targetComplaintId || !targetNotificationId || loading || error || handledNotification.current === targetNotificationId) return;
    if (!complaints.some(item => item._id === targetComplaintId)) return;
    handledNotification.current = targetNotificationId;
    markNotificationRead(targetNotificationId).catch(requestError => setError(formErrorMessage(requestError)));
  }, [complaints, error, loading, targetComplaintId, targetNotificationId]);

  useEffect(() => {
    if (!selectedId || loading) return;
    requestAnimationFrame(() => document.getElementById(`complaint-${selectedId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [selectedId, loading, complaints]);

  const edit = (complaint, key, value) => {
    setFormById(current => ({
      ...current,
      [complaint._id]: {
        status: complaint.status === 'Open' ? 'Pending' : complaint.status === 'Closed' ? 'Resolved' : complaint.status,
        actionNote: complaint.actionNote || '',
        resolutionNote: complaint.resolutionNote || '',
        ...current[complaint._id],
        [key]: value
      }
    }));
  };

  const update = async complaint => {
    const form = formById[complaint._id] || {
      status: complaint.status === 'Open' ? 'Pending' : complaint.status === 'Closed' ? 'Resolved' : complaint.status,
      actionNote: complaint.actionNote || '',
      resolutionNote: complaint.resolutionNote || ''
    };
    setError('');
    setNotice('');
    try {
      await apiRequest(`/${isWarden ? 'warden' : 'admin'}/complaints/${complaint._id}/status`, {
        method: 'PATCH',
        body: form
      });
      setNotice(`Complaint #${complaint._id.slice(-6)} updated.`);
      await load();
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    }
  };

  return <section className="panel">
    <div className="panel-heading">
      <div><h3>{isWarden ? 'Student complaints · assigned villa' : 'Student complaints'}</h3><p className="muted">{isWarden ? 'Only complaints for your assigned hostel and villa are available.' : 'Review and manage student complaints across hostels.'}</p></div>
      <span className="muted">{pagination.total || 0} complaints</span>
    </div>
    <div className="toolbar complaint-filters">
      {!isWarden && <>
        <select aria-label="Filter by hostel" value={hostelType} onChange={event => { setHostelType(event.target.value); setPage(1); }}><option value="all">All hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select>
        <select aria-label="Filter by villa" value={villa} onChange={event => { setVilla(event.target.value); setPage(1); }}><option value="all">All villas</option>{[1, 2, 3, 4, 5].map(number => <option key={number}>Villa {number}</option>)}</select>
      </>}
      <select aria-label="Filter by category" value={category} onChange={event => { setCategory(event.target.value); setPage(1); }}><option value="all">All categories</option>{categories.map(item => <option key={item}>{item}</option>)}</select>
      <select aria-label="Filter by status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">All statuses</option>{statuses.map(item => <option key={item}>{item}</option>)}<option>Open</option><option>Closed</option></select>
    </div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className="api-message success" role="status">{notice}</p>}
    {targetComplaintId && !loading && !complaints.some(item => item._id === targetComplaintId) && <p className="api-message" role="status">This complaint is no longer available or you do not have permission to access it.</p>}
    {loading ? <p className="empty">Loading complaints…</p> : !complaints.length ? <p className="empty">No complaints match these filters.</p> : <div className="table-scroll"><table>
      <thead><tr><th>Complaint</th><th>Student</th><th>Hostel / Villa</th><th>Room</th><th>Category</th><th>Status</th><th>Submitted</th><th>Details</th></tr></thead>
      <tbody>{complaints.map(item => <tr id={`complaint-${item._id}`} className={selectedId === item._id ? 'complaint-target' : ''} key={item._id}>
        <td>#{item._id.slice(-6)}<small className="subcell">{item.subject}</small></td>
        <td><b>{item.student?.fullName || 'Removed account'}</b><small className="subcell">{item.student?.registrationNumber || '—'} · {item.student?.phone || '—'}</small></td>
        <td>{item.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'}<small className="subcell">{item.villa}</small></td>
        <td>{[item.building, item.floor !== undefined ? `Floor ${item.floor}` : '', item.roomNumber || item.roomId].filter(Boolean).join(' · ')}</td>
        <td>{item.category}</td><td><span className={`message-read-badge ${item.status === 'Resolved' ? 'read' : 'unread'}`}>{item.status}</span></td><td>{dateLabel(item.createdAt)}</td>
        <td><button className="btn tiny light" type="button" onClick={() => setSelectedId(value => value === item._id ? '' : item._id)}>{selectedId === item._id ? 'Close' : 'Open details'}</button></td>
      </tr>)}</tbody>
    </table></div>}
    {selected && <section className="complaint-detail panel" aria-label="Complaint details">
      <div className="panel-heading"><div><h3>{selected.subject}</h3><p className="muted">Complaint #{selected._id} · Submitted {dateLabel(selected.createdAt)}</p></div></div>
      <div className="form-grid complaint-detail-grid">
        <div><b>Student</b><p>{selected.student?.fullName || 'Removed account'} · {selected.student?.registrationNumber || '—'}</p><p>{selected.student?.phone || '—'}</p></div>
        <div><b>Allocation</b><p>{selected.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'} · {selected.villa}</p><p>{[selected.building, selected.floor !== undefined ? `Floor ${selected.floor}` : '', selected.roomNumber || selected.roomId].filter(Boolean).join(' · ')}</p></div>
        <div><b>Category</b><p>{selected.category}</p></div><div><b>Status</b><p>{selected.status}</p></div>
        <div className="full-width"><b>Description</b><p>{selected.description}</p></div>
        {selected.assignedWarden && <div><b>Assigned warden</b><p>{selected.assignedWarden.fullName} · {selected.assignedWarden.registrationNumber}</p></div>}
        {selected.updatedBy && <div><b>Last handled by</b><p>{selected.updatedBy.fullName} · {selected.updatedBy.role}</p></div>}
      </div>
      <ComplaintEvidence key={selected._id} complaint={selected} categories={categories} reload={() => load(true)} />
      <div className="complaint-action-form">
        <h4>Update complaint</h4>
        <div className="form-grid">
          <label>Status<select value={(formById[selected._id]?.status || (selected.status === 'Open' ? 'Pending' : selected.status === 'Closed' ? 'Resolved' : selected.status))} onChange={event => edit(selected, 'status', event.target.value)}>{statuses.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Action note<textarea rows="3" maxLength="1000" value={formById[selected._id]?.actionNote ?? selected.actionNote ?? ''} onChange={event => edit(selected, 'actionNote', event.target.value)}/></label>
          <label>Resolution note<textarea rows="3" maxLength="1000" value={formById[selected._id]?.resolutionNote ?? selected.resolutionNote ?? ''} onChange={event => edit(selected, 'resolutionNote', event.target.value)}/></label>
        </div>
        <button className="btn" type="button" onClick={() => void update(selected)}>Save complaint update</button>
      </div>
      <div className="complaint-history"><h4>Action history</h4>{!selected.actionHistory?.length ? <p className="muted">No staff actions recorded yet.</p> : <ol>{[...selected.actionHistory].reverse().map((entry, index) => <li key={`${entry._id || entry.createdAt}-${index}`}><b>{entry.actor?.fullName || (entry.actorRole === 'admin' ? 'Administrator' : 'Warden')}</b> · {entry.status}<time>{dateLabel(entry.createdAt)}</time>{entry.actionNote && <p>Action: {entry.actionNote}</p>}{entry.resolutionNote && <p>Resolution: {entry.resolutionNote}</p>}</li>)}</ol>}</div>
    </section>}
    <div className="pagination"><span>Page {pagination.page || page} of {Math.max(1, pagination.pages || 1)}</span><div className="actions"><button className="btn tiny outline" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>Previous</button><button className="btn tiny outline" disabled={page >= (pagination.pages || 1) || loading} onClick={() => setPage(value => value + 1)}>Next</button></div></div>
  </section>;
}
