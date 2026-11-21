import { fieldMessages, serverFieldErrors } from './formErrors.js';
import { emailFormat } from './registrationValidation.js';

export function validateProfile(form, role) {
  const errors = {};
  if (!form.fullName?.trim() || form.fullName.trim().length < 2 || form.fullName.trim().length > 120) errors.fullName = 'Enter a full name between 2 and 120 characters.';
  if (!form.email?.trim() || form.email.trim().length > 254 || !emailFormat.test(form.email.trim())) errors.email = fieldMessages.email;
  else if (role === 'student' && !form.email.trim().toLowerCase().endsWith('@gmail.com')) errors.email = 'Student accounts require a Gmail address.';
  if (!/^\+?[0-9 ()-]{9,20}$/.test(form.phone?.trim() || '')) errors.phone = fieldMessages.phone;
  if (!form.address?.trim() || form.address.trim().length < 3 || form.address.trim().length > 500) errors.address = 'Enter an address between 3 and 500 characters.';
  return errors;
}

export function validatePasswordChange(form) {
  const errors = {};
  if (!form.currentPassword || form.currentPassword.length > 128) errors.currentPassword = 'Enter your current password.';
  const password = form.newPassword || '';
  if (password.length < 10 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) errors.newPassword = 'Use at least 10 characters with uppercase, lowercase, and a number.';
  else if (new TextEncoder().encode(password).length > 72) errors.newPassword = 'Password must be at most 72 UTF-8 bytes.';
  if (!form.confirmPassword || form.confirmPassword !== password) errors.confirmPassword = fieldMessages.confirmPassword;
  return errors;
}

export function validateNumberChange(form, user) {
  const errors = {};
  const number = form.registrationNumber?.trim().toUpperCase() || '';
  if (!number || number.length > 80) errors.registrationNumber = 'Enter a registration number of at most 80 characters.';
  else if (number === user.registrationNumber) errors.registrationNumber = 'Choose a different registration number.';
  else if (user.role === 'student') {
    try {
      const configured = user.registrationNumberPattern;
      const pattern = configured ? new RegExp(configured.source, configured.flags) : /^[A-Z0-9]+(?:\/[A-Z0-9]+){3,4}$/i;
      if (!pattern.test(number)) errors.registrationNumber = 'Use your university registration number format.';
    } catch { errors.registrationNumber = 'The registration number format is unavailable. Contact the administrator.'; }
  }
  else if (user.role === 'warden') {
    const match = number.match(/^SW\/([MF])\/V([1-5])\/\d{2}$/i);
    if (!match || match[1].toUpperCase() !== (user.hostelType === 'male' ? 'M' : 'F') || user.assignedVilla !== `Villa ${match[2]}`) errors.registrationNumber = 'Use SW/M/V1/01 or SW/F/V1/01, matching your assigned hostel and villa.';
  }
  if (user.role === 'admin') {
    if (!form.currentPassword || form.currentPassword.length > 128) errors.currentPassword = 'Enter your current password to verify this change.';
  } else if (!form.reason?.trim() || form.reason.trim().length > 500) errors.reason = 'Enter a reason of at most 500 characters.';
  return errors;
}

export function profileFieldErrors(error, aliases = {}, allowedFields) {
  return serverFieldErrors(error, aliases, allowedFields);
}
