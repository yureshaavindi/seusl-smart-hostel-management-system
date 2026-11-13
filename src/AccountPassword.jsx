import React, { useState } from 'react';
import { apiRequest } from './api/client.js';
import PasswordInput from './PasswordInput.jsx';

export default function AccountPassword() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const submit = async event => {
    event.preventDefault();
    setError(''); setNotice('');
    if (newPassword !== confirmPassword) { setError('New password and confirmation do not match.'); return; }
    setSaving(true);
    try {
      const result = await apiRequest('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
      setNotice(result.message);
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      window.setTimeout(() => window.location.assign('/login'), 1200);
    } catch (requestError) { setError(requestError.message); }
    finally { setSaving(false); }
  };
  return <section className="panel account-password">
    <div className="panel-heading"><div><h3>Change Password</h3><p className="muted">Use your current password to set a new password. Changing it signs out other active sessions.</p></div></div>
    <form className="form-grid" onSubmit={submit}>
      <label>Current password<PasswordInput aria-label="Current password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)}/></label>
      <label>New password<PasswordInput aria-label="New password" autoComplete="new-password" minLength="10" maxLength="72" required value={newPassword} onChange={event => setNewPassword(event.target.value)}/></label>
      <label>Confirm new password<PasswordInput aria-label="Confirm new password" autoComplete="new-password" minLength="10" maxLength="72" required value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)}/></label>
      <p className="muted full-width">Use at least 10 characters with uppercase, lowercase, and a number.</p>
      {error && <p className="api-message error full-width" role="alert">{error}</p>}
      {notice && <p className="api-message success full-width" role="status">{notice}</p>}
      <button className="btn" type="submit" disabled={saving}>{saving ? 'Updating…' : 'Change Password'}</button>
    </form>
  </section>;
}
