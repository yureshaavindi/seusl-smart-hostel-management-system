import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useState } from 'react';
import { apiRequest } from './api/client.js';

export default function StudentAllocation() {
  const [allocation, setAllocation] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  useEffect(() => { apiRequest('/student/allocation').then(data => setAllocation(data.allocation)).catch(e => setError(formErrorMessage(e))).finally(() => setLoading(false)); }, []);
  return <section className="panel"><div className="panel-heading"><div><h3>My confirmed allocation</h3><p className="muted">Room preference does not become an allocation until Admin confirms a bed.</p></div></div>{error&&<p className="api-message error" role="alert">{error}</p>}{loading?<p className="empty">Loading your allocation…</p>:!allocation?<p className="empty">No confirmed room allocation yet. Your preferred room remains a request.</p>:<div className="form-grid"><div><b>Hostel</b><p>{allocation.hostelType==='male'?'Male Hostel':'Female Hostel'}</p></div><div><b>Villa</b><p>{allocation.villa}</p></div><div><b>Building</b><p>{allocation.building}</p></div><div><b>Floor</b><p>{allocation.floor===0?'Ground floor':allocation.floor}</p></div><div><b>Room</b><p>{allocation.roomId} · {allocation.room?.roomType}</p></div><div><b>Bed</b><p>{allocation.bedNumber}</p></div></div>}</section>;
}
