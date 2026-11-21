import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useState } from 'react';
import { apiRequest } from './api/client.js';
import AccountPassword from './AccountPassword.jsx';

const fields = [
  ['Full name', 'fullName'],
  ['Warden registration number', 'registrationNumber'],
  ['Gender', 'gender'],
  ['Assigned hostel', 'hostelType'],
  ['Assigned villa', 'assignedVilla'],
  ['Warden room number', 'roomNumber'],
  ['Email address', 'email'],
  ['Account approval status', 'status']
];

export default function WardenProfile({ onUpdate }) {
  const [profile, setProfile] = useState(null);
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest('/warden/profile')
      .then(({ profile: data }) => {
        if (!active) return;
        setProfile(data);
        setFullName(data.fullName);
        setEmail(data.email);
        setPhone(data.phone);
        setAddress(data.address);
      })
      .catch(requestError => { if (active) setError(formErrorMessage(requestError)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const save = async event => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { profile: updated } = await apiRequest('/warden/profile', {
        method: 'PATCH',
        body: { fullName, email, phone, address }
      });
      setProfile(updated);
      setFullName(updated.fullName);
      setEmail(updated.email);
      setPhone(updated.phone);
      setAddress(updated.address);
      setEditing(false);
      onUpdate?.(updated);
      setNotice('Your profile was updated.');
    } catch (requestError) {
      setError(formErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setFullName(profile.fullName);
    setEmail(profile.email);
    setPhone(profile.phone);
    setAddress(profile.address);
    setError('');
    setEditing(false);
  };

  return <><section className="panel">
    <div className="panel-heading"><div><h3>Warden profile</h3><p className="muted">Your account and assigned staff accommodation.</p></div>{profile && !editing && <button className="btn light" type="button" onClick={() => { setError(''); setNotice(''); setEditing(true); }}>Edit Profile</button>}</div>
    {loading ? <p className="empty">Loading your profile…</p> : profile && <>
      <div className="form-grid warden-profile-table">
        {fields.map(([label, key]) => <div key={key}><b>{label}</b><p>{key === 'hostelType' ? (profile[key] === 'male' ? 'Male Hostel' : 'Female Hostel') : profile[key] || 'Not assigned'}</p></div>)}
        {!editing && <><div><b>Phone number</b><p>{profile.phone}</p></div><div className="full-width"><b>Residential address</b><p>{profile.address}</p></div></>}
      </div>
      {editing && <ValidatedForm className="warden-profile-edit" onSubmit={save}>
        <h4>Edit permitted profile details</h4>
        <div className="form-grid">
          <label>Full name<input required minLength="2" maxLength="120" value={fullName} onChange={event => setFullName(event.target.value)}/></label>
          <label>Email address<input required type="email" maxLength="254" value={email} onChange={event => setEmail(event.target.value)}/></label>
          <label>Phone number<input required type="tel" pattern="\\+?[0-9 ()-]{9,20}" title="Enter a valid phone number" value={phone} onChange={event => setPhone(event.target.value)}/></label>
          <label className="full-width">Residential address<textarea required minLength="3" maxLength="500" rows="3" value={address} onChange={event => setAddress(event.target.value)}/></label>
        </div>
        <div className="actions"><button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</button><button className="btn light" type="button" disabled={saving} onClick={cancel}>Cancel</button></div>
      </ValidatedForm>}
    </>}
    {error && <p className="api-message error" role="alert">{error}</p>}
    {notice && <p className="api-message success" role="status">{notice}</p>}
  </section><AccountPassword/></>;
}
