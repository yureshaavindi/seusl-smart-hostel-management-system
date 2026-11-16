import ValidatedForm from './ValidatedForm.jsx';
import { formValues, validatePasswordChange } from './authValidation.js';
import { formErrorMessage, serverFieldErrors } from './formErrors.js';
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
  const [fieldErrors, setFieldErrors] = useState({});

  const submit = async event => {
    event.preventDefault();
    setError(''); setNotice(''); setFieldErrors({});
    setSaving(true);
    try {
      const result = await apiRequest('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
      setNotice(result.message);
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      window.setTimeout(() => window.location.assign('/login'), 1200);
    } catch (requestError) {
      const fields = serverFieldErrors(requestError, {}, ['currentPassword', 'newPassword', 'confirmPassword']);
      if (requestError.status === 400 && requestError.message === 'Current password is incorrect.') fields.currentPassword = requestError.message;
      if (requestError.status === 400 && requestError.message === 'Choose a new password that is different from your current password.') fields.newPassword = requestError.message;
      setFieldErrors(fields); setError(Object.keys(fields).length ? '' : formErrorMessage(requestError));
    }
    finally { setSaving(false); }
  };
  return <section className="panel account-password">
    <div className="panel-heading"><div><h3>Change Password</h3><p className="muted">Use your current password to set a new password. Changing it signs out other active sessions.</p></div></div>
    <ValidatedForm className="form-grid" onSubmit={submit} validate={element => validatePasswordChange(formValues(element))} serverErrors={fieldErrors}>
      <label>Current password<PasswordInput name="currentPassword" aria-label="Current password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)}/></label>
      <label>New password<PasswordInput name="newPassword" aria-label="New password" autoComplete="new-password" minLength="10" maxLength="72" required value={newPassword} onChange={event => setNewPassword(event.target.value)}/></label>
      <label>Confirm new password<PasswordInput name="confirmPassword" aria-label="Confirm new password" autoComplete="new-password" minLength="10" maxLength="72" required value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)}/></label>
      <p className="muted full-width">Use at least 10 characters with uppercase, lowercase, and a number.</p>
      {error && <p className="api-message error full-width" role="alert">{error}</p>}
      {notice && <p className="api-message success full-width" role="status">{notice}</p>}
      <button className="btn" type="submit" disabled={saving}>{saving ? 'Updating…' : 'Change Password'}</button>
    </ValidatedForm>
  </section>;
}
