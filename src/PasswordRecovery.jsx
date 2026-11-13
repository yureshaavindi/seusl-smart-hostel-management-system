import React, { useState } from 'react';
import { ArrowRight, KeyRound } from 'lucide-react';
import { apiRequest } from './api/client.js';
import PasswordInput from './PasswordInput.jsx';

const resetAuthorizationKey = 'seusl-password-reset-authorization';

export function ForgotPasswordPage() {
  const [role, setRole] = useState('student');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await apiRequest('/auth/password-reset-requests', {
        method: 'POST',
        body: { role, registrationNumber, newPassword, confirmPassword }
      });
      setNotice(result.message || 'If the account is eligible, the password reset request has been submitted for administrator review.');
      setNewPassword('');
      setConfirmPassword('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  };

  return <main className="public-page narrow-page">
    <div className="page-heading center">
      <KeyRound size={32}/>
      <span className="public-eyebrow">ACCOUNT RECOVERY</span>
      <h1>Forgot Password?</h1>
      <p>Submit a request for administrator verification. Your password will not change until the request is approved.</p>
    </div>
    <form className="public-form" onSubmit={submit}>
      <label>Account role
        <select value={role} onChange={event => { setRole(event.target.value); setError(''); setNotice(''); }}>
          <option value="student">Student</option>
          <option value="warden">Sub-Warden</option>
        </select>
      </label>
      <label>Registration number
        <input autoComplete="username" required maxLength="80" value={registrationNumber} onChange={event => setRegistrationNumber(event.target.value)}/>
      </label>
      <label>New Password<PasswordInput aria-label="New Password" autoComplete="new-password" minLength="8" maxLength="72" required value={newPassword} onChange={event => setNewPassword(event.target.value)}/></label>
      <label>Confirm New Password<PasswordInput aria-label="Confirm New Password" autoComplete="new-password" minLength="8" maxLength="72" required value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)}/></label>
      {error && <p className="api-message error" role="alert">{error}</p>}
      {notice && <p className="api-message success" role="status">{notice}</p>}
      <button className="btn" type="submit" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit Password Reset Request'}</button>
    </form>
    <div className="demo-preview-links"><a href="/admin-recovery">Administrator account recovery <ArrowRight size={14}/></a><a href="/login">Return to login <ArrowRight size={14}/></a></div>
  </main>;
}

export function AdminRecoveryPage() {
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submit = async event => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result = await apiRequest('/auth/admin-recovery/verify', {
        method: 'POST',
        body: { registrationNumber, recoveryKey }
      });
      window.sessionStorage.setItem(resetAuthorizationKey, result.resetAuthorization);
      window.location.assign('/reset-password');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  };
  return <main className="public-page narrow-page">
    <div className="page-heading center"><KeyRound size={32}/><span className="public-eyebrow">ADMINISTRATOR RECOVERY</span><h1>Admin Account Recovery</h1><p>Use only the separately provisioned administrator recovery key.</p></div>
    <form className="public-form" onSubmit={submit}>
      <label>Administrator username<input autoComplete="username" required maxLength="80" value={registrationNumber} onChange={event => setRegistrationNumber(event.target.value)}/></label>
      <label>Admin recovery key<PasswordInput aria-label="Admin recovery key" autoComplete="off" minLength="32" maxLength="72" required value={recoveryKey} onChange={event => setRecoveryKey(event.target.value)}/></label>
      {error && <p className="api-message error" role="alert">{error}</p>}
      <button className="btn" type="submit" disabled={submitting}>{submitting ? 'Verifying…' : 'Continue'}</button>
    </form>
    <div className="demo-preview-links"><a href="/login">Return to login <ArrowRight size={14}/></a></div>
  </main>;
}

export function CreateNewPasswordPage() {
  const resetAuthorization = typeof window === 'undefined' || !window.sessionStorage
    ? ''
    : window.sessionStorage.getItem(resetAuthorizationKey) || '';
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setError('');
    if (!resetAuthorization) {
      setError('Your reset authorization is missing or expired. Start the administrator recovery process again.');
      return;
    }

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSaving(true);
    try {
      const result = await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: { resetAuthorization, newPassword }
      });
      window.sessionStorage.removeItem(resetAuthorizationKey);
      setDone(true);
      window.setTimeout(() => window.location.assign('/login'), 1600);
      return result;
    } catch (requestError) {
      if (requestError.status === 400) window.sessionStorage.removeItem(resetAuthorizationKey);
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  return <main className="public-page narrow-page">
    <div className="page-heading center">
      <KeyRound size={32}/>
      <span className="public-eyebrow">ACCOUNT RECOVERY</span>
      <h1>Create New Password</h1>
      <p>Choose a password with at least 8 characters.</p>
    </div>
    {!resetAuthorization && <p className="api-message error" role="alert">No reset authorization was found. Verify your administrator recovery key first.</p>}
    {done ? <p className="api-message success" role="status">Password updated successfully. Redirecting to login…</p> : <form className="public-form" onSubmit={submit}>
      <label>New Password<PasswordInput aria-label="New Password" autoComplete="new-password" minLength="8" maxLength="72" required value={newPassword} onChange={event => setNewPassword(event.target.value)}/></label>
      <label>Confirm New Password<PasswordInput aria-label="Confirm New Password" autoComplete="new-password" minLength="8" maxLength="72" required value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)}/></label>
      {error && <p className="api-message error" role="alert">{error}</p>}
      <button className="btn" type="submit" disabled={saving || !resetAuthorization}>{saving ? 'Updating…' : 'Update Password'}</button>
    </form>}
    <div className="demo-preview-links"><a href="/login">Return to login <ArrowRight size={14}/></a></div>
  </main>;
}

export const ResetPasswordPage = CreateNewPasswordPage;
