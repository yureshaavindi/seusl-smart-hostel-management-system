import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest } from './api/client.js';

const villas = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const sections = [{ type: 'male', name: 'Male Hostel' }, { type: 'female', name: 'Female Hostel' }];
const sectionName = type => type === 'male' ? 'Male Hostel' : 'Female Hostel';

export default function LiveRoomDirectory({ role, initialAvailability = 'all' }) {
  const [rooms, setRooms] = useState([]), [hostelType, setHostelType] = useState('all'), [villa, setVilla] = useState('All Villas'), [query, setQuery] = useState(''), [availability, setAvailability] = useState(initialAvailability), [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  useEffect(() => {
    let active = true, initialLoad = true;
    const endpoint = role === 'Admin' ? `/admin/rooms${hostelType === 'all' ? '' : `?hostelType=${hostelType}`}` : role === 'Warden' ? '/warden/rooms' : '/public/rooms';
    const refresh = () => apiRequest(endpoint).then(data => { if (active) { setRooms(data.rooms || []); setError(''); } }).catch(e => { if (active && initialLoad) setError(formErrorMessage(e)); }).finally(() => { if (active) { setLoading(false); initialLoad = false; } });
    setLoading(true); setError(''); void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    const refreshOnSettingsChange = () => void refresh();
    window.addEventListener('portal-payment-settings-refresh', refreshOnSettingsChange);
    return () => { active = false; clearInterval(timer); window.removeEventListener('portal-payment-settings-refresh', refreshOnSettingsChange); };
  }, [role, hostelType]);
  const wardenVilla = rooms[0]?.villa, wardenHostel = rooms[0]?.hostelType;
  const activeType = role === 'Warden' ? wardenHostel : hostelType;
  const visible = useMemo(() => rooms.filter(r => (role === 'Warden' || villa === 'All Villas' || r.villa === villa) && (availability === 'all' || (availability === 'available' ? r.availableBeds > 0 : r.availableBeds < r.capacity)) && (!query || `${r.roomId} ${r.building} ${r.roomType}`.toLowerCase().includes(query.toLowerCase()))), [rooms, villa, query, role, availability]);
  const pageSize = 50, pageCount = Math.max(1, Math.ceil(visible.length / pageSize)), pageRooms = visible.slice((page - 1) * pageSize, page * pageSize);
  const available = visible.filter(r => r.availableBeds > 0).length;
  const sectionRooms = type => rooms.filter(room => room.hostelType === type);
  return <><div className="section-intro"><p>Male and Female Hostels maintain independent villa, room, and bed inventories.</p><span className="muted">{role === 'Warden' ? `Assigned section: ${wardenHostel ? sectionName(wardenHostel) : 'Loading…'} · ${wardenVilla || ''}` : 'Live hostel inventory from MongoDB'}</span></div>
    {role === 'Admin' && sections.filter(section => hostelType === 'all' || hostelType === section.type).map(section => <div className="hostel-section" key={section.type}><h3>{section.name}</h3><div className="villa-grid">{villas.map(name => {
      const list = sectionRooms(section.type).filter(room => room.villa === name);
      const capacity = list.reduce((sum, room) => sum + room.capacity, 0), occupied = list.reduce((sum, room) => sum + room.occupiedBeds, 0);
      return <article className="villa-card" key={`${section.type}:${name}`}><div className="villa-top"><b>{name}</b><span className="tag">{list.length} rooms</span></div><p>{name === 'Villa 5' ? 'H1, H2, H3 · ground floor buildings' : 'Four floors · 50 rooms per floor · four beds per room'}</p><div className="villa-metrics"><span><b>{capacity}</b> Total beds</span><span><b>{occupied}</b> Occupied beds</span><span><b>{capacity - occupied}</b> Available beds</span></div></article>;
    })}</div></div>)}
    <section className="panel"><div className="panel-heading"><div><h3>Room directory</h3><p className="muted">{available} rooms have at least one available bed · fees are annual per room.</p></div><span className="muted">{visible.length} rooms</span></div>
      <div className="toolbar">{role === 'Admin' && <select aria-label="Filter by hostel" value={hostelType} onChange={e => { setHostelType(e.target.value); setVilla('All Villas'); setPage(1); }}><option value="all">All Hostels</option>{sections.map(section => <option key={section.type} value={section.type}>{section.name}</option>)}</select>}<select aria-label="Filter by villa" value={role === 'Warden' ? wardenVilla || 'All Villas' : villa} disabled={role === 'Warden'} onChange={e => { setVilla(e.target.value); setPage(1); }}><option>All Villas</option>{villas.map(name => <option key={name}>{name}</option>)}</select><select aria-label="Filter by availability" value={availability} onChange={e => { setAvailability(e.target.value); setPage(1); }}><option value="all">All rooms</option><option value="available">Available rooms</option><option value="occupied">Occupied rooms</option></select><div className="search"><input aria-label="Search room" placeholder="Search room or building" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }}/></div></div>
      {error && <p role="alert" className="api-message error">{error}</p>}{loading ? <p className="empty">Loading MongoDB room inventory…</p> : !visible.length ? <p className="empty">No rooms match this search.</p> : <div className="table-scroll"><table><thead><tr>{role !== 'Warden' && <th>Hostel</th>}<th>Villa / building</th><th>Floor</th><th>Room</th><th>Type</th><th>Capacity</th><th>Occupied</th><th>Available</th><th>Annual room fee</th></tr></thead><tbody>{pageRooms.map(room => <tr key={room.roomId}>{role !== 'Warden' && <td>{sectionName(room.hostelType)}</td>}<td>{room.villa}{room.villa === 'Villa 5' ? ` · ${room.building}` : ''}</td><td>{room.floor === 0 ? 'Ground' : room.floor}</td><td><b>{room.roomId}</b></td><td>{room.roomType}</td><td>{room.capacity}</td><td>{room.occupiedBeds}</td><td><span className={`room-status ${room.availableBeds ? 'open' : 'full'}`}>{room.availableBeds}</span></td><td>LKR {room.annualRoomFee.toLocaleString()}</td></tr>)}</tbody></table></div>}
      {!loading && visible.length > 0 && <div className="pagination"><span>{visible.length} matching rooms · page {page} of {pageCount}</span><div className="actions"><button className="btn tiny outline" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button className="btn tiny outline" disabled={page >= pageCount} onClick={() => setPage(value => value + 1)}>Next</button></div></div>}
    </section></>;
}
