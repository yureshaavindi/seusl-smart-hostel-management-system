import { z } from 'zod';

export const profileFields = 'fullName registrationNumber email phone address gender role hostelType assignedVilla studentRegistration allocationReviewStatus allocationReviewReason status isActive isRemoved createdAt updatedAt';
export const profileInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{9,20}$/),
  address: z.string().trim().min(3).max(500),
  expectedUpdatedAt: z.iso.datetime().optional()
}).strict();
export const numberRequestInput = z.object({
  requestedRegistrationNumber: z.string().trim().min(1).max(80).transform(value => value.toUpperCase()),
  reason: z.string().trim().min(1).max(500)
}).strict();
export const adminNumberInput = z.object({
  registrationNumber: z.string().trim().min(1).max(80).transform(value => value.toUpperCase()),
  currentPassword: z.string().min(1).max(128)
}).strict();

export function studentRegistrationPattern() {
  try { return new RegExp(process.env.STUDENT_REGISTRATION_REGEX || '^[A-Z0-9]+(?:/[A-Z0-9]+){3,4}$', 'i'); }
  catch { return null; }
}

export function registrationNumberError(number, user) {
  if (!number?.trim() || number.length > 80) return 'Enter a registration number of at most 80 characters.';
  if (user.role === 'student' && !studentRegistrationPattern()?.test(number)) return 'Registration number does not match the configured university format.';
  if (user.role === 'warden') {
    const match = number.match(/^SW\/([MF])\/V([1-5])\/\d{2}$/i);
    if (!match || !['male', 'female'].includes(user.hostelType) || !['Male', 'Female'].includes(user.gender) ||
      (user.gender === 'Male' ? 'male' : 'female') !== user.hostelType ||
      match[1].toUpperCase() !== (user.hostelType === 'male' ? 'M' : 'F') ||
      user.assignedVilla !== `Villa ${match[2]}`) return 'Warden registration number must match the assigned hostel and villa (SW/M/V1/01 or SW/F/V1/01).';
  }
  return null;
}

export function publicProfile(user, roomNumber) {
  const result = { id: String(user._id) };
  for (const field of profileFields.split(' ')) if (!['isActive', 'isRemoved'].includes(field) && user[field] !== undefined) result[field] = user[field];
  if (user.role === 'warden' && roomNumber !== undefined) result.roomNumber = roomNumber || null;
  if (user.role === 'student') {
    const pattern = studentRegistrationPattern();
    result.registrationNumberPattern = pattern ? { source: pattern.source, flags: pattern.flags } : null;
  }
  return result;
}

export const eligibleAccount = { status: 'Approved', isActive: true, isRemoved: { $ne: true } };
export function versionGuard(version) {
  return (version ?? 0) === 0 ? { $or: [{ tokenVersion: 0 }, { tokenVersion: { $exists: false } }] } : { tokenVersion: version };
}
export function profileError(message, status = 409, field) {
  return Object.assign(new Error(message), { profileError: true, status, ...(field ? { fieldErrors: { [field]: message } } : {}) });
}
export function inputError(res, error) {
  return res.status(400).json({ success: false, message: 'Please correct the highlighted fields.', fieldErrors: error.flatten().fieldErrors });
}
export function handleProfileError(error, res, next) {
  if (error.profileError) return res.status(error.status).json({ success: false, message: error.message, ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}) });
  if (error.code === 11000) {
    const field = error.keyPattern?.email ? 'email' : error.keyPattern?.registrationNumber ? 'registrationNumber' : null;
    const message = field ? 'This value is unavailable. Choose another value.' : 'A pending request already exists or the account changed. Refresh and try again.';
    return res.status(409).json({ success: false, message, ...(field ? { fieldErrors: { [field]: message } } : {}) });
  }
  if (error.hasErrorLabel?.('TransientTransactionError') || error.hasErrorLabel?.('UnknownTransactionCommitResult') || [112, 244, 251].includes(error.code)) {
    return res.status(409).json({ success: false, message: 'The account changed during this operation. Refresh before retrying.' });
  }
  return next(error);
}
