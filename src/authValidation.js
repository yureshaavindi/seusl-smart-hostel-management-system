import { fieldMessages } from './formErrors.js';

export function validateLogin(form) {
  const errors = {};
  if (!form.registrationNumber?.trim() || form.registrationNumber.trim().length > 80) errors.registrationNumber = 'Please enter your registered identifier.';
  // Legacy login credentials are intentionally not checked against new-password rules.
  if (!form.password || form.password.length > 128) errors.password = 'Please enter your password.';
  return errors;
}

export function validateRecovery(form, mode = 'request') {
  const errors = {};
  if (mode !== 'reset' && (!form.registrationNumber?.trim() || form.registrationNumber.trim().length > 80)) errors.registrationNumber = 'Please enter your registered identifier.';
  if (mode === 'admin') {
    if (!form.recoveryKey || form.recoveryKey.length < 32 || form.recoveryKey.length > 72) errors.recoveryKey = fieldMessages.recoveryKey;
    return errors;
  }
  if (mode === 'request' && !['student', 'warden'].includes(form.role)) errors.role = 'Please select your account role.';
  const password = form.newPassword || '';
  if (password.length < 8) errors.newPassword = 'Please enter a password with at least 8 characters.';
  else if (new TextEncoder().encode(password).length > 72) errors.newPassword = 'Password must be at most 72 UTF-8 bytes.';
  if (!form.confirmPassword || form.confirmPassword !== password || form.confirmPassword.length > 72) errors.confirmPassword = fieldMessages.confirmPassword;
  return errors;
}

export const formValues = form => Object.fromEntries(new FormData(form));

export function validatePasswordChange(form) {
  const errors = {};
  if (!form.currentPassword || form.currentPassword.length > 128) errors.currentPassword = 'Enter your current password.';
  const password = form.newPassword || '';
  if (password.length < 10 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) errors.newPassword = 'Use at least 10 characters with uppercase, lowercase, and a number.';
  else if (new TextEncoder().encode(password).length > 72) errors.newPassword = 'Password must be at most 72 UTF-8 bytes.';
  if (!form.confirmPassword || form.confirmPassword !== password) errors.confirmPassword = fieldMessages.confirmPassword;
  return errors;
}

