import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import { markNotificationRead } from './api/notifications.js';

const dateLabel = value => value ? new Date(value).toLocaleString() : '—';

export default function WardenApplications() {
  const [registrations, setRegistrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unavailableTarget, setUnavailableTarget] = useState(false);
  const handledNotification = useRef('');
  const targetId = new URLSearchParams(window.location.search).get('registration') || '';
  const notificationId = new URLSearchParams(window.location.search).get('notification') || '';
  useEffect(() => {
    let active = true;
    apiRequest('/warden/students')
      .then(result => { if (active) setRegistrations(result.pendingRegistrations || []); })
      .catch(requestError => { if (active) setError(formErrorMessage(requestError)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!loading && targetId) {
      const exists = registrations.some(item => item._id === targetId);
      setUnavailableTarget(!exists);
      if (exists) {
        requestAnimationFrame(() => document.getElementById(`application-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        if (notificationId && handledNotification.current !== notificationId) {
          handledNotification.current = notificationId;
          markNotificationRead(notificationId).catch(requestError => setError(formErrorMessage(requestError)));
        }
      }
    }
  }, [loading, targetId, notificationId, registrations]);
  return <section className="panel">
    <div className="panel-heading"><div><h3>Applications for your assigned villa</h3><p className="muted">Review pending student registrations and room preferences for your hostel and villa.</p></div><span className="muted">{registrations.length} pending</span></div>
    {error && <p className="api-message error" role="alert">{error}</p>}
    {targetId && !loading && unavailableTarget && <p className="api-message" role="status">This application is no longer pending or is not in your assigned villa.</p>}
    {loading ? <p className="empty">Loading applications…</p> : !registrations.length ? <p className="empty">No pending applications are available for your villa.</p> : <div className="table-scroll"><table><thead><tr><th>Student</th><th>Registration</th><th>Preferred room</th><th>Submitted</th><th>Status</th></tr></thead><tbody>
      {registrations.map(item => <tr key={item._id} id={`application-${item._id}`} className={targetId === item._id ? 'complaint-target' : ''}>
        <td>{item.fullName}</td><td>{item.registrationNumber}</td><td>{item.studentRegistration?.preferredVilla} · {item.studentRegistration?.preferredRoom}</td><td>{dateLabel(item.createdAt)}</td><td>{item.status}</td>
      </tr>)}
    </tbody></table></div>}
  </section>;
}
