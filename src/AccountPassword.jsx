import { formErrorMessage } from './formErrors.js';
import React, { useEffect, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';
import PasswordInput from './PasswordInput.jsx';
import ProfileField from './ProfileField.jsx';
import { validatePasswordChange, profileFieldErrors } from './profileValidation.js';
import { focusRegistrationError } from './registrationValidation.js';
import './profile.css';

export default function AccountPassword() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [errors, setErrors] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false), [attempt, setAttempt] = useState(0);
  const ref = useRef(null), inFlight = useRef(false), timer = useRef(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => { if (attempt) focusRegistrationError(ref.current, window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches); }, [attempt]);
  function change(key, value) {
    const next = { ...form, [key]: value }; setForm(next);
    const validation = validatePasswordChange(next);
    setErrors(previous => {
      const result = { ...previous };
      for (const field of key === 'newPassword' ? [key, 'confirmPassword'] : [key]) {
        if (result[field]) { if (validation[field]) result[field] = validation[field]; else delete result[field]; }
      }
      return result;
    });
  }
  async function submit(event) {
    event.preventDefault(); if (inFlight.current) return;
    setError(''); setNotice(''); const validation = validatePasswordChange(form); setErrors(validation);
    if (Object.keys(validation).length) { setAttempt(value => value + 1); return; }
    if (!window.confirm('Change your password? You will need to sign in again, and other sessions will be signed out.')) return;
    inFlight.current = true; setSaving(true);
    try {
      const result = await apiRequest('/auth/change-password', { method: 'POST', body: { currentPassword: form.currentPassword, newPassword: form.newPassword } });
      setNotice(result.message); setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      timer.current = window.setTimeout(() => window.location.assign('/login'), 1200);
    } catch (requestError) {
      const fields = profileFieldErrors(requestError, {}, ['currentPassword', 'newPassword', 'confirmPassword']); setErrors(fields); setError(Object.keys(fields).length ? '' : formErrorMessage(requestError)); setAttempt(value => value + 1);
      inFlight.current = false; setSaving(false);
    }
  }
  return <section className="panel account-password profile-feature">
    <div className="panel-heading"><div><h3>Change Password</h3><p className="muted">Changing your password signs out active sessions. Sign in again after saving.</p></div></div>
    <form className="form-grid" ref={ref} onSubmit={submit} noValidate aria-busy={saving}>
      {[['Current password', 'currentPassword'], ['New password', 'newPassword'], ['Confirm new password', 'confirmPassword']].map(([label, key]) =>
        <ProfileField key={key} id={`password-${key}`} label={label} error={errors[key]}><PasswordInput required disabled={saving} aria-label={label} autoComplete={key === 'currentPassword' ? 'current-password' : 'new-password'} value={form[key]} onChange={event => change(key, event.target.value)}/></ProfileField>)}
      <p className="muted full-width">Use at least 10 characters with uppercase, lowercase, a number, and at most 72 UTF-8 bytes.</p>
      {error && <p className="api-message error full-width" role="alert" data-form-error tabIndex={-1}>{error}</p>}
      {notice && <p className="api-message success full-width" role="status">{notice}</p>}
      <button className="btn" type="submit" disabled={saving}>{saving ? (notice ? 'Password updated' : 'Updating…') : 'Change Password'}</button>
    </form>
  </section>;
}
