import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { apiRequest } from './api/client.js';
import { adminDirectoryFilters } from './adminDirectoryFilters.js';

const sectionName = type => type === 'male' ? 'Male Hostel' : type === 'female' ? 'Female Hostel' : 'Assignment required';

export default function AdminStudents({ preset = {} }) {
  const initialFilters = adminDirectoryFilters(preset);
  const [role, setRole] = useState(initialFilters.role);
  const [status, setStatus] = useState(initialFilters.status);
  const [hostelType, setHostelType] = useState(initialFilters.hostelType);
  const [searchValue, setSearchValue] = useState(''), [search, setSearch] = useState('');
  const [page, setPage] = useState(1), [data, setData] = useState({ users: [], pagination: { page: 1, pages: 0, total: 0 } });
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState(''), [removing, setRemoving] = useState('');
  const [wardenEdits, setWardenEdits] = useState({});
  const [savingWarden, setSavingWarden] = useState('');

  useEffect(() => {
    setRole(preset.role || 'student');
    setStatus(preset.status || 'all');
    setHostelType(preset.hostelType || 'all');
    setPage(1);
  }, [preset.role, preset.status, preset.hostelType]);

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true); setError('');
    const params = new URLSearchParams({ role, status, page: String(page), limit: '25', search });
    if (hostelType !== 'all') params.set('hostelType', hostelType);
    try { setData(await apiRequest(`/admin/users?${params}`)); }
    catch (e) { setError(formErrorMessage(e)); }
    finally { if (!quiet) setLoading(false); }
  };
  useEffect(() => { void load(); const timer = setInterval(() => void load(true), 15000); return () => clearInterval(timer); }, [role, status, hostelType, page, search]);
  useEffect(() => {
    const refresh = () => void load(true);
    window.addEventListener('portal-dashboard-refresh', refresh);
    return () => window.removeEventListener('portal-dashboard-refresh', refresh);
  }, [role, status, hostelType, page, search]);

  const remove = async user => {
    const message = `Remove ${user.fullName} (${user.registrationNumber})?\n\nThis deactivates their login, cancels the pending application, and releases their active bed. Historical payments, complaints, and audit records are retained.\n\nChoose OK only to confirm removal.`;
    if (!window.confirm(message)) return;
    setRemoving(user._id); setError(''); setNotice('');
    try {
      const result = await apiRequest(`/admin/students/${user._id}/remove`, { method: 'PATCH', body: {} });
      setNotice(`${user.fullName} was removed. The dashboard and room occupancy will reflect the change from MongoDB.`);
      await load();
    } catch (e) { setError(formErrorMessage(e)); }
    finally { setRemoving(''); }
  };

  const wardenEdit = user => wardenEdits[user._id] || {
    phone: user.phone || '',
    hostelType: user.hostelType || '',
    assignedVilla: user.assignedVilla || '',
    publicPhoneApproved: Boolean(user.publicPhoneApproved)
  };
  const updateWardenEdit = (user, field, value) => {
    setWardenEdits(current => ({ ...current, [user._id]: { ...wardenEdit(user), [field]: value } }));
  };
  const saveWardenContact = async user => {
    setSavingWarden(user._id); setError(''); setNotice('');
    try {
      const result = await apiRequest(`/admin/users/${user._id}/warden-contact`, { method: 'PATCH', body: wardenEdit(user) });
      setNotice(`${user.fullName}'s assignment, room ${result.warden.roomNumber}, and public contact settings were updated.`);
      setWardenEdits(current => { const next = { ...current }; delete next[user._id]; return next; });
      await load(true);
    } catch (requestError) { setError(formErrorMessage(requestError)); }
    finally { setSavingWarden(''); }
  };

  const users = data.users || [], pagination = data.pagination || {};
  return <section className="panel">
    <div className="panel-heading"><div><h3>{role === 'student' ? 'Student directory' : 'Sub-Warden directory'}</h3><p className="muted">Live records from MongoDB. Passwords and hashes are never returned.</p></div><span className="muted">{pagination.total || 0} records</span></div>
    <div className="toolbar admin-reg-filters">
      <select aria-label="Account role" value={role} onChange={event => { setRole(event.target.value); setPage(1); }}><option value="student">Students</option><option value="warden">Sub-Wardens</option></select>
      <select aria-label="Account status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">All active records</option><option>Pending Approval</option><option>Approved</option><option>Rejected</option><option>Suspended</option><option>Removed</option></select>
      <select aria-label="Hostel section" value={hostelType} onChange={event => { setHostelType(event.target.value); setPage(1); }}><option value="all">All Hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select>
      <ValidatedForm className="search" onSubmit={event => { event.preventDefault(); setPage(1); setSearch(searchValue.trim()); }}><Search size={16}/><input aria-label="Search people" placeholder="Search name or registration" value={searchValue} onChange={event => setSearchValue(event.target.value)}/><button className="link" type="submit">Search</button></ValidatedForm>
    </div>
    {error && <p className="api-message error" role="alert">{error}</p>}{notice && <p className="api-message success" role="status">{notice}</p>}
    {role === 'warden' && !loading && <section className="warden-contact-management" aria-label="Warden assignments and public contacts">
      <div className="panel-heading"><div><h3>Warden assignments and public contacts</h3><p className="muted">Only approved, active wardens can be updated. Public phone display requires explicit administrator approval.</p></div></div>
      {!users.length ? <p className="empty">No warden records match these filters.</p> : users.map(user => {
        const edit = wardenEdit(user);
        const enabled = user.status === 'Approved' && user.isActive && !user.isRemoved;
        return <article className="warden-contact-row" key={user._id}>
          <div className="warden-contact-identity"><b>{user.fullName}</b><span>{sectionName(user.hostelType)} · {user.assignedVilla || 'No villa assigned'} · Room {user.wardenRoom?.roomNumber || 'not assigned'} · {user.status} · {user.isActive ? 'Active account' : 'Inactive account'}</span></div>
          <label>Contact telephone<input type="tel" value={edit.phone} maxLength="30" disabled={!enabled} onChange={event => updateWardenEdit(user, 'phone', event.target.value)}/></label>
          <label>Assigned hostel<select value={edit.hostelType} disabled={!enabled} onChange={event => updateWardenEdit(user, 'hostelType', event.target.value)}><option value="">Select hostel</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select></label>
          <label>Assigned villa<select value={edit.assignedVilla} disabled={!enabled} onChange={event => updateWardenEdit(user, 'assignedVilla', event.target.value)}><option value="">Select villa</option>{[1,2,3,4,5].map(number => <option key={number}>Villa {number}</option>)}</select></label>
          <label className="warden-public-toggle"><input type="checkbox" checked={edit.publicPhoneApproved} disabled={!enabled} onChange={event => updateWardenEdit(user, 'publicPhoneApproved', event.target.checked)}/> Share phone with assigned students</label>
          <button className="btn tiny" type="button" disabled={!enabled || savingWarden === user._id} onClick={() => void saveWardenContact(user)}>{savingWarden === user._id ? 'Saving…' : 'Save warden settings'}</button>
          {!enabled && <small className="subcell">Approve this warden before changing assignments or public contact settings.</small>}
        </article>;
      })}
    </section>}
    {loading ? <p className="empty">Loading directory…</p> : users.length === 0 ? <p className="empty">No records match these filters.</p> : <div className="table-scroll"><table><thead><tr><th>Name / contact</th><th>Registration</th><th>Gender / hostel</th><th>Villa</th><th>Building / floor</th><th>Room / bed</th><th>Status</th><th>Allocation</th><th>Registered</th>{role === 'student' && <th>Action</th>}</tr></thead><tbody>{users.map(user => {
      const allocation = user.allocation;
      const location = allocation || user.preferredRoomDetail;
      const villa = location?.villa || user.studentRegistration?.preferredVilla || user.assignedVilla || '—';
      const room = location?.roomId || user.studentRegistration?.preferredRoom || '—';
      return <tr key={user._id}><td><b>{user.fullName}</b><small className="subcell">{user.email} · {user.phone}</small><small className="subcell">{user.address}</small></td><td>{user.registrationNumber}</td><td>{user.gender}<small className="subcell">{sectionName(user.hostelType)}</small></td><td>{villa}</td><td>{location?.building || '—'}<small className="subcell">{location ? (location.floor === 0 ? 'Ground floor' : `Floor ${location.floor}`) : '—'}</small></td><td>{room}{allocation?.bedNumber ? ` · ${allocation.bedNumber}` : ''}</td><td>{user.isRemoved ? 'Removed' : user.status}</td><td>{allocation ? 'Allocated' : user.allocationReviewStatus === 'Review Required' ? 'Review required' : 'Not allocated'}</td><td>{user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '—'}</td>{role === 'student' && <td>{user.isRemoved ? '—' : <button className="btn tiny danger" disabled={removing === user._id} onClick={() => void remove(user)}><Trash2 size={13}/>{removing === user._id ? 'Removing…' : 'Delete student'}</button>}</td>}</tr>;
    })}</tbody></table></div>}
    <div className="pagination"><span>Page {pagination.page || page} of {Math.max(1, pagination.pages || 1)}</span><div className="actions"><button className="btn tiny outline" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>Previous</button><button className="btn tiny outline" disabled={page >= (pagination.pages || 1) || loading} onClick={() => setPage(value => value + 1)}>Next</button></div></div>
  </section>;
}
