import { fieldMessages, serverFieldErrors } from './formErrors.js';

const subWardenMessages = {
  reg: 'Please enter a valid Sub-Warden registration number.',
  villa: 'Please select your assigned villa.'
};

const villas = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
// Match the backend's default registration and Zod email formats. The server
// remains authoritative, including any custom STUDENT_REGISTRATION_REGEX.
const studentNumber = /^[A-Z0-9]+(?:\/[A-Z0-9]+){3,4}$/i;
export const emailFormat = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
const text = value => typeof value === 'string' ? value.trim() : '';

export function validateRegistration(form, { warden = false, rooms = [] } = {}) {
  const errors = {};
  const name = text(form.name), reg = text(form.reg), email = text(form.email);
  if (!name) errors.name = fieldMessages.name;
  else if (name.length < 2 || name.length > 120) errors.name = 'Full name must be between 2 and 120 characters.';
  if (!reg) errors.reg = warden ? subWardenMessages.reg : fieldMessages.reg;
  else if (reg.length > 80) errors.reg = 'Registration number must be at most 80 characters.';
  else if (warden) {
    const match = reg.match(/^SW\/([MF])\/V([1-5])\/\d{2}$/i);
    if (!match) errors.reg = subWardenMessages.reg;
    else if ((['Male', 'Female'].includes(form.gender) && match[1].toUpperCase() !== (form.gender === 'Male' ? 'M' : 'F')) ||
      (villas.includes(form.villa) && match[2] !== form.villa.slice(-1))) {
      errors.reg = 'Registration number must match your gender, hostel section, and assigned villa.';
    }
  } else if (!studentNumber.test(reg)) errors.reg = fieldMessages.reg;
  if (!['Female', 'Male'].includes(form.gender)) errors.gender = fieldMessages.gender;
  if (!villas.includes(form.villa)) errors.villa = warden ? subWardenMessages.villa : fieldMessages.villa;
  if (!warden) {
    if (form.villa === 'Villa 5' && !['H1', 'H2', 'H3'].includes(form.building)) errors.building = 'Select a building.';
    if (villas.includes(form.villa) && form.villa !== 'Villa 5' && !['1', '2', '3', '4'].includes(form.floor)) errors.floor = 'Select a floor.';
    const room = rooms.find(item => item.roomId === form.room && item.hostelType === (form.gender === 'Male' ? 'male' : 'female') && item.villa === form.villa);
    if (!form.room) errors.room = 'Select an available room preference.';
    else if (form.room.length < 3 || form.room.length > 40 || !room || !(room.availableBeds > 0) ||
      (form.villa === 'Villa 5' && room.building !== form.building) ||
      (form.villa !== 'Villa 5' && String(room.floor) !== form.floor)) {
      errors.room = 'This room is no longer available for your selection. Choose another available room.';
    }
    if (form.rulesAccepted !== true) errors.rulesAccepted = fieldMessages.rulesAccepted;
  }
  if (!text(form.phone)) errors.phone = fieldMessages.phone;
  else if (!/^\+?[0-9 ()-]{9,20}$/.test(text(form.phone))) errors.phone = fieldMessages.phone;
  if (!text(form.address)) errors.address = fieldMessages.address;
  else if (text(form.address).length < 3 || text(form.address).length > 500) errors.address = 'Address must be between 3 and 500 characters.';
  if (!email) errors.email = fieldMessages.email;
  else if (email.length > 254 || !emailFormat.test(email)) errors.email = fieldMessages.email;
  else if (!warden && !email.toLowerCase().endsWith('@gmail.com')) errors.email = 'Student registration requires a Gmail address.';
  const password = form.password || '';
  if (!password) errors.password = fieldMessages.password;
  else if (password.length < 10 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    errors.password = fieldMessages.password;
  } else if (new TextEncoder().encode(password).length > 72) errors.password = 'Password must be at most 72 UTF-8 bytes.';
  if (!form.confirmPassword) errors.confirmPassword = fieldMessages.confirmPassword;
  else if (form.confirmPassword.length > 128) errors.confirmPassword = 'Password confirmation is too long.';
  else if (password !== form.confirmPassword) errors.confirmPassword = fieldMessages.confirmPassword;
  return errors;
}

export function registrationPayload(form, warden) {
  const common = {
    fullName: text(form.name), registrationNumber: text(form.reg).toUpperCase(),
    gender: form.gender, hostelType: form.gender === 'Male' ? 'male' : 'female',
    phone: text(form.phone), address: text(form.address), email: text(form.email).toLowerCase(),
    password: form.password, confirmPassword: form.confirmPassword
  };
  return warden ? { ...common, assignedVilla: form.villa } : {
    ...common, preferredVilla: form.villa, preferredRoom: form.room, rulesAccepted: Boolean(form.rulesAccepted)
  };
}

const fieldNames = { fullName: 'name', registrationNumber: 'reg', gender: 'gender', hostelType: 'gender',
  assignedVilla: 'villa', preferredVilla: 'villa', preferredRoom: 'room', phone: 'phone', address: 'address',
  email: 'email', password: 'password', confirmPassword: 'confirmPassword', rulesAccepted: 'rulesAccepted' };

export function registrationServerErrors(error, { warden = false } = {}) {
  const fields = serverFieldErrors(error, fieldNames, Object.values(fieldNames));
  if (warden) {
    for (const key of ['reg', 'villa']) {
      if (fields[key] === fieldMessages[key]) fields[key] = subWardenMessages[key];
    }
  }
  if (Object.keys(fields).length || !(error.status >= 400 && error.status < 500) || [401, 403, 429].includes(error.status)) return fields;
  // These are exact known domain failures. Ambiguous duplicate identifiers stay
  // at form level: the API does not identify which of the two values conflicts.
  const targets = {
    'Registration number does not match the configured university format.': 'reg',
    'Passwords do not match.': 'confirmPassword',
    'Password must be at most 72 UTF-8 bytes.': 'password',
    'This email address is already in use.': 'email',
    'This registration number is already in use.': 'reg',
    'This registration number is already registered.': 'reg',
    'Student registration requires a Gmail address.': 'email',
    'Warden registration number must match the hostel section and assigned villa (SW/M/V1/01 or SW/F/V1/01).': 'reg',
    'Your gender is not eligible for the selected villa.': 'villa',
    'Gender must match the configured hostel section.': 'villa',
    'This villa’s gender eligibility must be configured before student room requests can be submitted.': 'villa',
    'This hostel villa must be initialized before warden registration.': 'villa',
    'A pending or approved sub-warden already occupies this villa position.': 'villa',
    'The selected room is not part of this villa.': 'room',
    'This room has no vacant beds. Choose another available room.': 'room'
  };
  if (error.code === 'ROOM_UNAVAILABLE') fields.room = 'Please select an available room.';
  else if (Object.hasOwn(targets, error.message)) fields[targets[error.message]] = error.message;
  return fields;
}

export function focusRegistrationError(form, reducedMotion = false) {
  const control = form?.querySelector('[aria-invalid="true"]') || form?.querySelector('[data-form-error]');
  control?.scrollIntoView?.({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
  control?.focus?.({ preventScroll: true });
}
