import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useMemo, useState } from 'react';
import { BedDouble } from 'lucide-react';
import { apiRequest } from './api/client.js';

export default function PublicRooms() {
  const [rooms, setRooms] = useState([]), [hostelType, setHostelType] = useState('all'), [villa, setVilla] = useState('All villas'), [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  const refresh = () => apiRequest('/public/rooms').then(data => setRooms(data.rooms || [])).catch(e => setError(formErrorMessage(e))).finally(() => setLoading(false));
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    const refreshOnSettingsChange = () => void refresh();
    window.addEventListener('portal-payment-settings-refresh', refreshOnSettingsChange);
    return () => { clearInterval(timer); window.removeEventListener('portal-payment-settings-refresh', refreshOnSettingsChange); };
  }, []);
  const filtered = useMemo(() => rooms.filter(r => (hostelType === 'all' || r.hostelType === hostelType) && (villa === 'All villas' || r.villa === villa) && (!query || `${r.roomId} ${r.building} ${r.roomType}`.toLowerCase().includes(query.toLowerCase()))), [rooms, hostelType, villa, query]);
  return <main className="public-page"><div className="page-heading"><span className="public-eyebrow">PUBLIC ROOM DIRECTORY</span><h1>Available Rooms</h1><p>Live bed availability from the hostel room inventory. No student personal details are shown.</p></div>
    <div className="room-filters"><label>Hostel<select value={hostelType} onChange={e=>{setHostelType(e.target.value);setVilla('All villas')}}><option value="all">All Hostels</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select></label><label>Villa<select value={villa} onChange={e=>setVilla(e.target.value)}><option>All villas</option>{[1,2,3,4,5].map(n=><option key={n}>Villa {n}</option>)}</select></label><label>Search room<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Room or building"/></label></div>
    {error&&<p role="alert" className="api-message error">{error}</p>}{loading?<p className="empty">Loading current availability…</p>:!filtered.length?<p className="empty">No available rooms match this selection.</p>:<><p className="muted">{filtered.length.toLocaleString()} available rooms · rooms with no free beds are omitted</p><div className="room-cards">{filtered.slice(0,180).map(r=><article className="room-card" key={r.roomId}><div className="room-card-head"><BedDouble/><span className="room-status open">{r.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel'}</span></div><h3>{r.roomId}</h3><p>{r.villa}{r.villa==='Villa 5'?` · ${r.building}`:''} · {r.floor===0?'Ground floor':`Floor ${r.floor}`}</p><dl><div><dt>Room type</dt><dd>{r.roomType}</dd></div><div><dt>Total capacity</dt><dd>{r.capacity} beds</dd></div><div><dt>Available beds</dt><dd>{r.availableBeds}</dd></div><div><dt>Annual room fee</dt><dd>LKR {r.annualRoomFee.toLocaleString()}</dd></div></dl><a href="/register">Request this room <span aria-hidden="true">→</span></a></article>)}</div></>}
  </main>;
}
