import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Save } from 'lucide-react';
import { apiRequest } from './api/client.js';

const sections = [
  { type: 'male', title: 'Male Hostel', genderCategory: 'boys', code: 'M' },
  { type: 'female', title: 'Female Hostel', genderCategory: 'girls', code: 'F' }
];

export default function AdminHostelConfiguration() {
  const [hostels, setHostels] = useState([]), [error, setError] = useState(''), [notice, setNotice] = useState(''), [saving, setSaving] = useState('');
  const load = () => apiRequest('/admin/hostels').then(data => setHostels(data.hostels || [])).catch(e => setError(formErrorMessage(e)));
  useEffect(() => { void load(); }, []);
  const save = async hostel => {
    const key = `${hostel.hostelType}:${hostel.name}`;
    setSaving(key); setError(''); setNotice('');
    try {
      const result = await apiRequest(`/admin/hostels/${hostel.hostelType}/${encodeURIComponent(hostel.name)}`, {
        method: 'PATCH', body: { genderCategory: hostel.genderCategory, wardenRegistrationCode: hostel.wardenRegistrationCode }
      });
      setHostels(items => items.map(item => item.hostelType === result.hostel.hostelType && item.name === result.hostel.name ? result.hostel : item));
      setNotice(`${sections.find(section => section.type === hostel.hostelType)?.title} · ${hostel.name} configuration saved.`);
    } catch (e) { setError(formErrorMessage(e)); }
    finally { setSaving(''); }
  };
  return <section className="panel">
    <div className="panel-heading"><h3>Hostel sections and villa configuration</h3><span className="muted">One central Admin · ten separately scoped villas</span></div>
    <p className="muted">Hostel section and eligible gender are fixed together. The registration prefix is M for Male Hostel and F for Female Hostel.</p>
    {error && <p className="api-message error"><AlertCircle size={16}/>{error}</p>}{notice && <p className="api-message success"><CheckCircle2 size={16}/>{notice}</p>}
    {sections.map(section => <div key={section.type} className="hostel-section"><h4>{section.title}</h4><div className="hostel-config-grid">{hostels.filter(h => h.hostelType === section.type).map(hostel => {
      const key = `${hostel.hostelType}:${hostel.name}`;
      return <article className="settings-villa" key={key}><b>{hostel.name}</b><p className="muted">{section.genderCategory === 'boys' ? 'Male students and wardens' : 'Female students and wardens'}</p><code>SW/{section.code}/V{hostel.name.slice(-1)}/01</code><button className="btn" disabled={saving === key} onClick={() => save(hostel)}><Save size={15}/>{saving === key ? 'Saving…' : 'Save section settings'}</button></article>;
    })}</div></div>)}
  </section>;
}
