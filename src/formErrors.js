export const SERVER_ERROR = 'Something went wrong. Please try again.';
const ORIGIN_ERROR = 'This site is not authorized to connect to the hostel API. Contact the hostel administrator.';
export const NETWORK_ERROR = 'Unable to connect. Please check your internet connection and try again.';
export const fieldMessages = {
  name: 'Please enter your full name.', fullName: 'Please enter your full name.',
  reg: 'Please enter a valid university registration number.', registrationNumber: 'Please enter a valid university registration number.',
  requestedRegistrationNumber: 'Please enter a valid university registration number.',
  gender: 'Please select your gender.', hostelType: 'Please select your hostel section.',
  villa: 'Please select your preferred villa.', preferredVilla: 'Please select your preferred villa.', assignedVilla: 'Please select your preferred villa.',
  phone: 'Please enter a valid phone number.', address: 'Please enter your residential address.',
  email: 'Please enter a valid email address.', password: 'Please enter a password that meets the requirements.',
  newPassword: 'Please enter a password that meets the requirements.', currentPassword: 'Please enter your current password.',
  confirmPassword: 'Passwords do not match.', rulesAccepted: 'Please agree to the hostel rules and privacy notice.',
  preferredRoom: 'Please select an available room.', room: 'Please select an available room.',
  reason: 'Please enter a reason of at most 500 characters.', recoveryKey: 'Please enter a valid administrator recovery key.',
  subject: 'Please enter a valid subject.', description: 'Please enter a valid description.',
  amount: 'Please enter a valid payment amount.', receiptReference: 'Please enter a valid receipt reference.'
};

// Only locally authored messages reach the UI. Never interpolate server text,
// database values, request references, or validation-library diagnostics.
const knownMessages = new Set([
  ...Object.values(fieldMessages),
  'Student registration requires a Gmail address.', 'Student accounts require a Gmail address.',
  'Current password is incorrect.', 'Choose a new password that is different from your current password.',
  'Password must be at most 72 UTF-8 bytes.',
  'Registration number or password is incorrect.',
  'Your registration is awaiting administrator approval.',
  'This registration was not approved. Contact the hostel office.',
  'This account is inactive. Contact the hostel office.',
  'Administrator identifier or recovery key is incorrect.',
  'Your profile changed while you were editing. Reload it before saving again.',
  'The account changed during this operation. Refresh before retrying.',
  'A pending request already exists or the account changed. Refresh and try again.',
  'Account security state changed. Sign in again.',
  'Account security state changed. Sign in again before changing your password.',
  'Request changed. Refresh and verify again.',
  'Notification not found.',
  'That email address is already associated with another account.',
  'A confirmed active room allocation is required before submitting a fee payment.',
  'An active annual fee obligation is required to start a demo payment.',
  'An active room allocation is required to start a demo payment.',
  'Demo transaction not found.',
  'The active fee obligation or allocation changed. Refresh fee records before retrying.',
  'Demo payment failed because the available balance changed before checkout completed.',
  'Demo checkout expired. Your balance was not changed.',
  'The student does not have an active fee obligation in your assigned hostel and villa.',
  'This receipt number has already been recorded.',
  'Only pending payment receipts can be reviewed.',
  'This villa is not configured for the selected hostel type.',
  'Warden contact details are not available yet or have not been approved for public display.',
  'Room inventory is not provisioned for this hostel. Contact the hostel administrator.',
  'Complaint was changed by another user. Refresh and retry.',
  'Complaint not found in your authorized scope.',
  'An active room allocation is required to submit a maintenance complaint.',
  'The complaint photo must be 3 MB or smaller.',
  'Upload one JPEG, PNG, or WebP photo.',
  'The receipt image must be 3 MB or smaller.',
  'Upload one JPEG, PNG, or WebP receipt image.',
  'Choose a valid JPEG, PNG, or WebP receipt image of up to 16 megapixels.',
  'Choose a receipt for a payment in Sri Lankan rupees.',
  'The receipt details could not be read. Try a clearer image or enter them manually.',
  'Choose a valid JPEG, PNG, or WebP photo of up to 16 megapixels.',
  'AI review was not requested for this complaint.',
  'Provide a valid category, urgency, and summary.',
  'You do not have permission to create hostel rules.',
  'Select a hostel before selecting a specific villa.',
  'Wardens may create rules only for their assigned hostel and villa.',
  'You do not have permission to edit hostel rules.',
  'Wardens cannot change rule scope, publication status, or importance.',
  'The rule changed while you were editing it. Refresh and retry.',
  'Wardens may edit only their own rules in their assigned hostel and villa.',
  'Hostel rule not found.',
  'You do not have permission to delete hostel rules.',
  'Wardens may delete only their own rules in their assigned hostel and villa.',
  'A hostel type is required when targeting one villa.',
  'Wardens may announce only to students in their assigned hostel and villa.',
  'Wardens cannot edit announcements.',
  'Announcement not found.',
  'Wardens may delete only announcements they created.',
  'This password reset request changed, was already reviewed, or is no longer available. Refresh and verify the current request before retrying.',
  'The account is no longer eligible for password recovery. No changes were made.',
  'The account changed during review. Refresh the request and verify eligibility before retrying.',
  'The password reset request changed during review.',
  'Contact message not found.',
  'Dedicated warden room is not initialized for this villa.',
  'Approved active warden not found.',
  'The assigned hostel type must match the warden’s registered gender.',
  'Another warden is already assigned to this hostel and villa.',
  'Only rejected, non-removed student registrations can be reconsidered.',
  'Allocation changed while removal was being processed.',
  'Student is already removed or does not exist.',
  'Another request changed this allocation or room. Refresh and try again.',
  'Only active, approved students without removal status can be reconciled.',
  'Student already has an active allocation.',
  'Registration request not found.',
  'A warden room or villa assignment is already reserved. Review the current approved assignments.',
  'Room unavailable — review required. Another request occupied the final bed. The registration remains pending.',
  'The warden registration prefix must match the hostel section.',
  'Hostel section not found.', 'Hostel not found.',
  'Hostel gender category cannot conflict with its hostel section.',
  'A confirmed hostel allocation is required to message your warden.',
  'A warden is not currently assigned to your confirmed villa.',
  'Message not found in your conversations.', 'Message not found in your assigned villa.',
  'Warden profile not found.',
  'Account security state or registration number changed. Refresh and try again.',
  'Choose a different registration number.',
  'A pending request already exists or your account changed. Refresh to view its status.',
  'This request changed or was already reviewed. Refresh before deciding.',
  'The account is no longer available for this request.',
  'The account registration number has changed. Reject this request and ask for a new one.',
  'The requested registration number is no longer available.',
  'This account request changed. Refresh before deciding.',
  'This request was processed concurrently. Refresh its status.',
  'Profile is no longer available.', 'Authentication required.',
  'This administrator reset authorization is invalid, expired, or already used.',
  'Choose a number different from your current registration number.',
  'This registration number is unavailable.',
  'Registration number does not match the configured university format.',
  'Warden registration number must match the assigned hostel and villa (SW/M/V1/01 or SW/F/V1/01).',
  'Warden registration number must match the hostel section and assigned villa (SW/M/V1/01 or SW/F/V1/01).',
  'Your gender is not eligible for the selected villa.',
  'Gender must match the configured hostel section.',
  'This villa’s gender eligibility must be configured before student room requests can be submitted.',
  'This hostel villa must be initialized before warden registration.',
  'A pending or approved sub-warden already occupies this villa position.',
  'The selected room is not part of this villa.',
  'This room has no vacant beds. Choose another available room.',
  'That room is full or unavailable. Select another room with a vacant bed.',
  'Registration number or email is already in use.',
  'This registration number or email address is already registered.',
  'This registration number is already registered.',
  'This email address is already in use.', 'This registration number is already in use.',
  'Only pending applications or approved students without an allocation can update a room preference.',
  'A confirmed allocation already exists. Contact the hostel administrator to request a room change.',
  'Selected hostel section does not match the saved student registration.',
  'The selected villa is not configured for this student’s hostel section.',
  'The registration changed while the preference was being saved. Refresh and try again.'
]);

export function safeFieldMessage(field, message) {
  if (!Object.hasOwn(fieldMessages, field)) return undefined;
  if (message === 'This value is unavailable. Choose another value.') {
    if (field === 'email') return 'This email address is already in use.';
    if (['reg', 'registrationNumber', 'requestedRegistrationNumber'].includes(field)) return 'This registration number is already in use.';
  }
  if (knownMessages.has(message)) return message;
  // Translate recognizable schema diagnostics, but do not turn arbitrary
  // technical failures into a claim that a user's input is invalid.
  if (typeof message === 'string' && /^(?:Too (?:small|big):|Invalid (?:input|email|option|string)|Required$|String must contain|Expected )/.test(message)) return fieldMessages[field];
  return undefined;
}

export function safeApiMessage(status, message, code) {
  if (status === 503 && code === 'DATABASE_UNAVAILABLE') return 'The hostel database is temporarily unavailable. Try again shortly.';
  if (status === 503 && code === 'INVENTORY_NOT_PROVISIONED') return 'Room inventory has not been set up. Contact the hostel administrator.';
  if (status === 503 && code === 'RECEIPT_SCAN_UNAVAILABLE') return 'Receipt scanning is temporarily unavailable. Enter the details manually.';
  if (status === 503 && code === 'AUTH_NOT_CONFIGURED') return 'Sign-in is temporarily unavailable. Contact the hostel administrator.';
  if (status === 403 && (message === 'Request origin is not allowed.' || message === ORIGIN_ERROR)) return ORIGIN_ERROR;
  if (status >= 500) return SERVER_ERROR;
  if (status === 429) return 'Too many attempts. Please wait before trying again.';
  if (code === 'NOT_A_BANK_RECEIPT') return 'Choose a bank receipt showing a completed transfer or deposit.';
  if (code === 'RECEIPT_SCAN_REQUIRED') return 'Scan this receipt image again before attaching it.';
  if (code === 'RECEIPT_PAYMENT_NOT_FOUND') return 'This payment is no longer available for a receipt upload.';
  if (code === 'ROOM_UNAVAILABLE') return fieldMessages.room;
  return knownMessages.has(message) ? message : SERVER_ERROR;
}

export function formErrorMessage(error) {
  if (error?.code === 'NETWORK_ERROR') return NETWORK_ERROR;
  return safeApiMessage(error?.status, error?.message, error?.code);
}

export function serverFieldErrors(error, aliases = {}, allowedFields) {
  if (!(error?.status >= 400 && error.status < 500) || [401, 403, 429].includes(error.status)) return {};
  const fields = {};
  const add = (key, value) => {
    const message = safeFieldMessage(key, Array.isArray(value) ? value.find(item => typeof item === 'string') : value);
    const target = Object.hasOwn(aliases, key) ? aliases[key] : key;
    if (message && (!allowedFields || allowedFields.includes(target))) fields[target] = message;
  };
  for (const [key, value] of Object.entries(error.fieldErrors || {})) add(key, value);
  for (const issue of Array.isArray(error.issues) ? error.issues : []) add(issue.path?.[0], issue.message);
  return fields;
}
