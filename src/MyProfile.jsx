import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import AccountPassword from './AccountPassword.jsx';
import PasswordInput from './PasswordInput.jsx';
import ProfileField from './ProfileField.jsx';
import { focusRegistrationError } from './registrationValidation.js';
import { profileFieldErrors, validateNumberChange, validateProfile } from './profileValidation.js';
import './profile.css';

const details = [['Full name', 'fullName'], ['Email address', 'email'], ['Phone number', 'phone'], ['Address', 'address']];
const date = value => value ? new Date(value).toLocaleString() : '—';
export const statusClass = value => value === 'Approved' ? 'good' : value === 'Rejected' ? 'bad' : 'warn';

export function RegistrationNumberPanel({ user, onChanged }) {
  const admin = user.role === 'admin';
  const [form, setForm] = useState({ registrationNumber: '', reason: '', currentPassword: '' });
  const [errors, setErrors] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false), [attempt, setAttempt] = useState(0);
  const [requests, setRequests] = useState([]), [page, setPage] = useState(1), [pages, setPages] = useState(1);
  const [hasPending, setHasPending] = useState(false);
  const [loading, setLoading] = useState(!admin), [historyError, setHistoryError] = useState('');
  const ref = useRef(null), inFlight = useRef(false), refresh = useRef(onChanged), sequence = useRef(0), statuses = useRef('');
  refresh.current = onChanged;
  async function loadHistory() {
    const version = ++sequence.current;
    try {
      const result = await apiRequest(`/profile/registration-number-requests?page=${page}`);
      if (version !== sequence.current) return;
      const signature = result.requests.map(item => `${item._id}:${item.status}`).join(',');
      if (statuses.current && signature !== statuses.current) refresh.current();
      statuses.current = signature;
      setRequests(result.requests); setPages(Math.max(1, result.pagination.totalPages)); setHistoryError('');
      setHasPending(result.hasPendingRequest === true);
    } catch (requestError) { if (version === sequence.current) setHistoryError(formErrorMessage(requestError)); }
    finally { if (version === sequence.current) setLoading(false); }
  }
  useEffect(() => {
    if (admin) return;
    setLoading(true); void loadHistory();
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void loadHistory(); }, 15000);
    return () => { sequence.current++; window.clearInterval(timer); };
  }, [admin, page]);
  useEffect(() => { if (attempt) focusRegistrationError(ref.current, window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches); }, [attempt]);
  function change(key, value) {
    const next = { ...form, [key]: value }; setForm(next);
    const validation = validateNumberChange(next, user);
    setErrors(previous => { const result = { ...previous }; if (result[key]) { if (validation[key]) result[key] = validation[key]; else delete result[key]; } return result; });
  }
  async function submit(event) {
    event.preventDefault(); if (inFlight.current) return;
    setError(''); setNotice(''); const validation = validateNumberChange(form, user); setErrors(validation);
    if (Object.keys(validation).length) { setAttempt(value => value + 1); return; }
    if (!window.confirm(admin ? 'Change your own registration number? Other sessions will be signed out.' : 'Submit this change for administrator approval? Your current registration number stays unchanged until approved.')) return;
    inFlight.current = true; setSaving(true);
    try {
      const result = await apiRequest(admin ? '/profile/registration-number' : '/profile/registration-number-requests', {
        method: admin ? 'PATCH' : 'POST', body: admin ? { registrationNumber: form.registrationNumber.trim().toUpperCase(), currentPassword: form.currentPassword }
          : { requestedRegistrationNumber: form.registrationNumber.trim().toUpperCase(), reason: form.reason.trim() }
      });
      setNotice(result.message); setForm({ registrationNumber: '', reason: '', currentPassword: '' });
      refresh.current(result.profile);
      if (!admin) { setPage(1); if (page === 1) await loadHistory(); }
    } catch (requestError) { const fields = profileFieldErrors(requestError, { requestedRegistrationNumber: 'registrationNumber' }, ['registrationNumber', 'reason', 'currentPassword']); setErrors(fields); setError(Object.keys(fields).length ? '' : formErrorMessage(requestError)); setAttempt(value => value + 1); }
    finally { inFlight.current = false; setSaving(false); }
  }
  const pending = hasPending || requests.some(item => item.status === 'Pending');
  return <section className="panel profile-feature">
    <div className="panel-heading"><div><h3>{admin ? 'Change Your Registration Number' : 'Request Registration Number Change'}</h3>
      <p className="muted">{admin ? 'Verify your current password to change your identifier. Your account and records remain linked.' : 'An administrator must approve a change. Your account, room allocation, and payment history remain linked.'}</p></div></div>
    <form ref={ref} onSubmit={submit} noValidate aria-busy={saving}>
      <div className="form-grid">
        <ProfileField id="identifier-current" label="Current registration number" required={false}><input readOnly value={user.registrationNumber || ''}/></ProfileField>
        <ProfileField id="identifier-new" label={admin ? 'New registration number' : 'Requested new registration number'} error={errors.registrationNumber}>
          <input required disabled={saving || pending} value={form.registrationNumber} onChange={event => change('registrationNumber', event.target.value)}/>
        </ProfileField>
        {admin ? <ProfileField id="identifier-password" label="Current password" error={errors.currentPassword}><PasswordInput required autoComplete="current-password" disabled={saving} value={form.currentPassword} onChange={event => change('currentPassword', event.target.value)}/></ProfileField>
          : <ProfileField id="identifier-reason" label="Reason for change" error={errors.reason}><textarea required rows="3" disabled={saving || pending} value={form.reason} onChange={event => change('reason', event.target.value)}/></ProfileField>}
      </div>
      {error && <p className="api-message error" role="alert" data-form-error tabIndex={-1}>{error}</p>}
      {notice && <p className="api-message success" role="status">{notice}</p>}
      {pending && <p className="api-message" role="status">You already have a pending request. Wait for the administrator's decision.</p>}
      <div className="profile-actions"><button className="btn" type="submit" disabled={saving || pending || loading}>{saving ? 'Saving…' : admin ? 'Update Registration Number' : 'Submit Change Request'}</button></div>
    </form>
    {!admin && <div>
      <h4>Your requests</h4>
      {historyError && <p className="api-message error" role="alert">{historyError}</p>}
      {loading ? <p role="status">Loading your requests…</p> : requests.length === 0 ? <p className="muted">No registration number change requests.</p> : requests.map(item =>
        <article className="profile-request" key={item._id}>
          <div className="profile-request-heading"><b>{item.currentRegistrationNumber} → {item.requestedRegistrationNumber}</b><span className={`pill ${statusClass(item.status)}`}>{item.status}</span></div>
          <p>{item.reason}</p><small>Requested: {date(item.createdAt)}{item.reviewedAt ? ` · Reviewed: ${date(item.reviewedAt)}` : ''}</small>
        </article>)}
      {pages > 1 && <div className="profile-actions"><button className="btn light" type="button" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="btn light" type="button" disabled={page >= pages || loading} onClick={() => setPage(value => value + 1)}>Next</button></div>}
    </div>}
  </section>;
}

export default function MyProfile({ user, onUpdate }) {
  const [profile, setProfile] = useState(null), [form, setForm] = useState({}), [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [errors, setErrors] = useState({});
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [attempt, setAttempt] = useState(0);
  const ref = useRef(null), inFlight = useRef(false), update = useRef(onUpdate), sequence = useRef(0);
  update.current = onUpdate;
  function accept(data) { setProfile(previous => ({ ...previous, ...data })); update.current?.(data); }
  async function load(data) {
    if (data) { accept(data); return; }
    const version = ++sequence.current;
    try { const result = await apiRequest('/profile'); if (version === sequence.current) { accept(result.profile); setError(''); } }
    catch (requestError) { if (version === sequence.current) setError(formErrorMessage(requestError)); }
    finally { if (version === sequence.current) setLoading(false); }
  }
  useEffect(() => {
    void load(); const onFocus = () => void load(); window.addEventListener('focus', onFocus);
    return () => { sequence.current++; window.removeEventListener('focus', onFocus); };
  }, [user?.id]);
  useEffect(() => { if (attempt) focusRegistrationError(ref.current, window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches); }, [attempt]);
  function change(key, value) {
    const next = { ...form, [key]: value }; setForm(next); const validation = validateProfile(next, profile.role);
    setErrors(previous => { const result = { ...previous }; if (result[key]) { if (validation[key]) result[key] = validation[key]; else delete result[key]; } return result; });
  }
  async function save(event) {
    event.preventDefault(); if (inFlight.current) return;
    setError(''); setNotice(''); const validation = validateProfile(form, profile.role); setErrors(validation);
    if (Object.keys(validation).length) { setAttempt(value => value + 1); return; }
    if (form.email.trim().toLowerCase() !== profile.email && !window.confirm('Update the email address associated with your account?')) return;
    inFlight.current = true; setSaving(true);
    try {
      const result = await apiRequest('/profile', { method: 'PATCH', body: { ...Object.fromEntries(details.map(([, key]) => [key, form[key].trim()])), expectedUpdatedAt: form.expectedUpdatedAt } });
      accept(result.profile); setEditing(false); setNotice(result.message);
      window.dispatchEvent(new Event('portal-notifications-refresh'));
    } catch (requestError) {
      const fields = profileFieldErrors(requestError, {}, ['fullName', 'email', 'phone', 'address']); setErrors(fields); setError(Object.keys(fields).length ? '' : formErrorMessage(requestError)); setAttempt(value => value + 1);
    } finally { inFlight.current = false; setSaving(false); }
  }
  return <div className="profile-feature">
    <section className="panel" ref={ref}>
      <div className="panel-heading"><div><h3>My Profile</h3><p className="muted">Manage your account details securely.</p></div>
        {profile && !editing && <button className="btn light" type="button" onClick={() => { setForm({ ...profile, expectedUpdatedAt: profile.updatedAt }); setErrors({}); setError(''); setNotice(''); setEditing(true); }}>Edit Profile</button>}
      </div>
      {loading ? <p role="status">Loading your profile…</p> : profile && <>
        <dl className="profile-info">
          {(editing ? [] : details).concat([['Registration number', 'registrationNumber'], ['Role', 'role'], ['Account status', 'status']], profile.role === 'warden' ? [['Gender', 'gender'], ['Assigned hostel', 'hostelType'], ['Assigned villa', 'assignedVilla'], ['Warden room number', 'roomNumber']] : profile.role === 'student' ? [['Gender', 'gender'], ['Assigned hostel', 'hostelType']] : []).map(([label, key]) =>
            <div key={key}><dt>{label}</dt><dd>{key === 'role' ? profile.role === 'warden' ? 'Sub-Warden' : profile.role === 'admin' ? 'Administrator' : 'Student' : key === 'hostelType' ? profile.hostelType === 'male' ? 'Male Hostel' : 'Female Hostel' : profile[key] || 'Not assigned'}</dd></div>)}
        </dl>
        {editing && <form onSubmit={save} noValidate aria-busy={saving}>
          <div className="form-grid">{details.map(([label, key]) => <ProfileField id={`profile-${key}`} key={key} label={label} error={errors[key]}>
            {key === 'address' ? <textarea required rows="3" disabled={saving} value={form[key] || ''} onChange={event => change(key, event.target.value)}/>
              : <input required disabled={saving} type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'} value={form[key] || ''} onChange={event => change(key, event.target.value)}/>}
          </ProfileField>)}</div>
          <div className="profile-actions"><button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</button><button className="btn light" type="button" disabled={saving} onClick={() => { setEditing(false); setError(''); setErrors({}); }}>Cancel</button>
            <button className="btn light" type="button" disabled={saving} onClick={async () => { if (window.confirm('Reload your profile and discard unsaved edits?')) { setEditing(false); await load(); } }}>Reload Profile</button></div>
        </form>}
      </>}
      {error && <p className="api-message error" role="alert" data-form-error tabIndex={-1}>{error}</p>}
      {notice && <p className="api-message success" role="status">{notice}</p>}
      {!loading && !profile && <button className="btn light" onClick={() => { setLoading(true); void load(); }}>Retry</button>}
    </section>
    {profile && <><AccountPassword/><RegistrationNumberPanel user={profile} onChanged={data => void load(data)}/></>}
  </div>;
}
