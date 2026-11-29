import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import User from '../models/User.js';
import { getDatabaseState } from '../config/database.js';
import HostelVilla from '../models/HostelVilla.js';
import HostelRoom from '../models/HostelRoom.js';
import Allocation from '../models/Allocation.js';
import PasswordResetToken from '../models/PasswordResetToken.js';
import PasswordResetRequest from '../models/PasswordResetRequest.js';
import PortalNotification from '../models/PortalNotification.js';
import AuditLog from '../models/AuditLog.js';
import { hostelTypeForGender, isHostelPolicyCompatible } from '../services/hostelSections.js';
import { requireAuth } from '../middleware/auth.js';
import { readRoomAvailability } from '../services/roomAvailability.js';
import { createLoginRateLimiter } from '../middleware/loginRateLimit.js';
import { studentRegistrationPattern } from '../services/profilePolicy.js';

const router = Router();
const roles = { Student: 'student', Warden: 'warden', Admin: 'admin', student: 'student', warden: 'warden', admin: 'admin' };
const villaNames = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
// bcrypt truncates after 72 UTF-8 bytes, which can be fewer than 72 characters.
// Apply this to new passwords only; retain legacy credential verification.
const withinBcryptLimit = value => Buffer.byteLength(value, 'utf8') <= 72;
const passwordLimitMessage = 'Password must be at most 72 UTF-8 bytes.';
const passwordSchema = z.string().min(10).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/).refine(withinBcryptLimit, passwordLimitMessage);
const recoveryPasswordSchema = z.string().min(8).refine(withinBcryptLimit, passwordLimitMessage);
const requestedPasswordSchema = z.string().min(8).refine(withinBcryptLimit, passwordLimitMessage);
const commonRegistration = z.object({
  fullName: z.string().trim().min(2).max(120),
  registrationNumber: z.string().trim().min(4).max(80),
  gender: z.enum(['Female', 'Male', 'Other']),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{9,20}$/),
  address: z.string().trim().min(3).max(500),
  email: z.string().trim().email().max(254),
  password: passwordSchema,
  confirmPassword: z.string().min(1).max(128)
});

const studentSchema = commonRegistration.extend({
  registrationNumber: z.string().trim().refine(value => studentRegistrationPattern()?.test(value) ?? false, 'Registration number does not match the configured university format.'),
  gender: z.enum(['Female', 'Male']),
  hostelType: z.enum(['male', 'female']),
  preferredVilla: z.enum(villaNames),
  preferredRoom: z.string().trim().min(3).max(40),
  rulesAccepted: z.literal(true)
}).refine(data => data.password === data.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match.' })
  .refine(data => hostelTypeForGender(data.gender) === data.hostelType, { path: ['hostelType'], message: 'Hostel section must match the student gender.' });
const wardenSchema = commonRegistration.extend({
  gender: z.enum(['Female', 'Male']),
  registrationNumber: z.string().trim().regex(/^SW\/[MF]\/V[1-5]\/\d{2}$/i),
  hostelType: z.enum(['male', 'female']),
  assignedVilla: z.enum(villaNames)
}).refine(data => data.password === data.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match.' })
  .refine(data => hostelTypeForGender(data.gender) === data.hostelType, { path: ['hostelType'], message: 'Hostel section must match the warden gender.' });
const loginSchema = z.object({
  role: z.enum(['student', 'warden', 'admin', 'Student', 'Warden', 'Admin']),
  registrationNumber: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(128)
});

const loginLimiter = createLoginRateLimiter();
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many registration attempts. Try again later.' }
});
const preferenceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many preference update attempts. Try again later.' }
});
const passwordResetRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many recovery attempts. Try again later.' }
});
const passwordResetAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many password update attempts. Try again later.' }
});
const dummyHashPromise = bcrypt.hash('not-a-real-account-password', 12);
const dummyAdminRecoveryHashPromise = bcrypt.hash('not-a-real-admin-recovery-key', 12);

function validationError(res, error) {
  return res.status(400).json({ success: false, message: error.issues?.[0]?.message || 'Invalid request.' });
}

function duplicateError(error) {
  return error?.code === 11000;
}

function duplicateField(error) {
  if (error?.keyPattern?.registrationNumber) return 'registrationNumber';
  if (error?.keyPattern?.email) return 'email';
  return null;
}

function duplicateRegistrationResponse(res, field) {
  if (field === 'registrationNumber') {
    const message = 'This registration number is already registered.';
    return res.status(409).json({ success: false, message, fieldErrors: { registrationNumber: message } });
  }
  if (field === 'email') {
    const message = 'This email address is already in use.';
    return res.status(409).json({ success: false, message, fieldErrors: { email: message } });
  }
  return res.status(409).json({ success: false, message: 'This registration number or email address is already registered.' });
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 8 * 60 * 60 * 1000
  };
}

function safeUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    registrationNumber: user.registrationNumber,
    email: user.email,
    phone: user.phone,
    address: user.address,
    gender: user.gender,
    role: user.role,
    hostelType: user.hostelType,
    status: user.status,
    assignedVilla: user.assignedVilla,
    studentRegistration: user.studentRegistration,
    allocationReviewStatus: user.allocationReviewStatus,
    allocationReviewReason: user.allocationReviewReason,
    createdAt: user.createdAt
  };
}

async function createPendingUser({ data, role, hostelType, studentRegistration, assignedVilla }) {
  const normalizedReg = data.registrationNumber.toUpperCase();
  const normalizedEmail = data.email.toLowerCase();
  const passwordHash = await bcrypt.hash(data.password, 12);
  const fields = {
    fullName: data.fullName,
    registrationNumber: normalizedReg,
    email: normalizedEmail,
    phone: data.phone,
    address: data.address,
    gender: data.gender,
    role,
    hostelType,
    status: 'Pending Approval',
    isActive: false,
    passwordHash,
    ...(studentRegistration ? { studentRegistration } : {}),
    ...(studentRegistration ? { allocationReviewStatus: 'Pending' } : {}),
    ...(assignedVilla ? { assignedVilla, wardenVillaKey: `${hostelType}:${assignedVilla}` } : {})
  };

  const session = await mongoose.startSession();
  let user;
  let duplicateFieldName;
  try {
    await session.withTransaction(async () => {
      const existing = await User.findOne({ $or: [{ registrationNumber: normalizedReg }, { email: normalizedEmail }] }).select('registrationNumber email').session(session);
      if (existing) {
        duplicateFieldName = existing.registrationNumber === normalizedReg ? 'registrationNumber' : 'email';
        return;
      }
      [user] = await User.create([fields], { session });
      const administrators = await User.find({ role: 'admin', status: 'Approved', isActive: true, isRemoved: { $ne: true } }).select('_id').session(session).lean();
      const notifications = administrators.map(admin => ({
        recipient: admin._id,
        kind: role === 'student' ? 'student-registration' : 'warden-registration',
        title: role === 'student' ? 'New student registration' : 'New warden registration',
        body: role === 'student' ? 'A student registration is awaiting review.' : 'A sub-warden registration is awaiting review.',
        registration: user._id
      }));
      if (role === 'student') {
        const warden = await User.findOne({
          role: 'warden', status: 'Approved', isActive: true, isRemoved: { $ne: true },
          hostelType, assignedVilla: studentRegistration.preferredVilla
        }).select('_id').session(session).lean();
        if (warden) notifications.push({
          recipient: warden._id,
          kind: 'warden-application',
          title: 'New application',
          body: `A student application is awaiting review for ${studentRegistration.preferredVilla}.`,
          registration: user._id
        });
      }
      if (notifications.length) await PortalNotification.create(notifications, { session, ordered: true });
    });
    return user ? { user } : { duplicate: true, duplicateField: duplicateFieldName };
  } catch (error) {
    if (duplicateError(error)) return { duplicate: true, duplicateField: duplicateField(error) };
    throw error;
  } finally { await session.endSession(); }
}

async function issueAdminResetAuthorization(user) {
  const rawAuthorization = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawAuthorization).digest('hex');
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await PasswordResetToken.deleteMany({ user: user._id, purpose: 'admin-key', consumedAt: null }, { session });
      await PasswordResetToken.create([{
        user: user._id,
        tokenHash,
        purpose: 'admin-key',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000)
      }], { session });
    });
    return rawAuthorization;
  } finally { await session.endSession(); }
}

router.post('/register/student', registerLimiter, async (req, res, next) => {
  const parsed = studentSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const data = parsed.data;
  const hostelType = hostelTypeForGender(data.gender);
  if (data.hostelType !== hostelType) return res.status(400).json({ success: false, message: 'Hostel section must match the student gender.' });
  if (!data.email.toLowerCase().endsWith('@gmail.com')) {
    return res.status(400).json({ success: false, message: 'Student registration requires a Gmail address.' });
  }
  const requestedRoom = data.preferredRoom.toUpperCase();
  try {
    const hostel = await HostelVilla.findOne({ hostelType, name: data.preferredVilla });
    if (!hostel || hostel.genderCategory === 'unconfigured') {
      return res.status(409).json({ success: false, message: 'This villa’s gender eligibility must be configured before student room requests can be submitted.' });
    }
    if (!isHostelPolicyCompatible(hostel, hostelType, data.gender)) {
      return res.status(400).json({ success: false, message: 'Your gender is not eligible for the selected villa.' });
    }
    const room = await HostelRoom.findOne({ roomId: requestedRoom, hostelType });
    if (!room || room.villa !== data.preferredVilla) return res.status(400).json({ success: false, message: 'The selected room is not part of this villa.' });
    const [availability] = await readRoomAvailability({ roomId: room.roomId });
    if (!availability?.availableBeds) return res.status(409).json({ success: false, code: 'ROOM_UNAVAILABLE', message: 'This room has no vacant beds. Choose another available room.' });
    const result = await createPendingUser({
      data,
      role: 'student',
      hostelType,
      studentRegistration: { hostelType, preferredVilla: data.preferredVilla, preferredRoom: requestedRoom }
    });
    if (result.duplicate) return duplicateRegistrationResponse(res, result.duplicateField);
    return res.status(201).json({ success: true, message: 'Registration submitted. Awaiting administrator approval.', registrationId: result.user.id });
  } catch (error) { return next(error); }
});

router.post('/register/warden', registerLimiter, async (req, res, next) => {
  const parsed = wardenSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const data = parsed.data;
  const villaNumber = data.assignedVilla.slice(-1);
  const hostelType = hostelTypeForGender(data.gender);
  const registrationMatch = data.registrationNumber.match(/^SW\/([MF])\/V([1-5])\/\d{2}$/i);
  const expectedCode = hostelType === 'male' ? 'M' : 'F';
  if (data.hostelType !== hostelType || !registrationMatch || registrationMatch[2] !== villaNumber || registrationMatch[1].toUpperCase() !== expectedCode) {
    return res.status(400).json({ success: false, message: 'Warden registration number must match the hostel section and assigned villa (SW/M/V1/01 or SW/F/V1/01).' });
  }

  try {
    const hostel = await HostelVilla.findOne({ hostelType, name: data.assignedVilla });
    if (!hostel) {
      return res.status(409).json({ success: false, message: 'This hostel villa must be initialized before warden registration.' });
    }
    if (!isHostelPolicyCompatible(hostel, hostelType, data.gender)) {
      return res.status(400).json({ success: false, message: 'Gender must match the configured hostel section.' });
    }
    const result = await createPendingUser({ data, role: 'warden', hostelType, assignedVilla: data.assignedVilla });
    if (result.duplicate) return duplicateRegistrationResponse(res, result.duplicateField);
    return res.status(201).json({ success: true, message: 'Registration submitted. Awaiting administrator approval.', registrationId: result.user.id });
  } catch (error) {
    if (duplicateError(error)) return res.status(409).json({ success: false, message: 'A pending or approved sub-warden already occupies this villa position.' });
    return next(error);
  }
});

const preferenceUpdateSchema = z.object({
  registrationNumber: z.string().trim().min(4).max(80),
  password: z.string().min(1).max(128),
  hostelType: z.enum(['male', 'female']),
  preferredVilla: z.enum(villaNames),
  preferredRoom: z.string().trim().min(3).max(40)
});

router.post('/registration/preference', preferenceLimiter, async (req, res, next) => {
  const parsed = preferenceUpdateSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  if (getDatabaseState() !== 'connected') return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Registration updates are temporarily unavailable. Please try again shortly.' });

  try {
    const { registrationNumber, password, hostelType, preferredVilla } = parsed.data;
    const user = await User.findOne({ role: 'student', registrationNumber: registrationNumber.toUpperCase() }).select('+passwordHash');
    const passwordMatches = await bcrypt.compare(password, user?.passwordHash || await dummyHashPromise);
    if (!user || !passwordMatches) return res.status(401).json({ success: false, message: 'Registration number or password is incorrect.' });
    if (!['Pending Approval', 'Approved'].includes(user.status)) return res.status(409).json({ success: false, code: 'REGISTRATION_NOT_EDITABLE', message: 'Only pending applications or approved students without an allocation can update a room preference.' });
    if (user.status === 'Approved' && await Allocation.exists({ student: user._id, status: 'Active' })) return res.status(409).json({ success: false, code: 'ALLOCATION_ALREADY_CONFIRMED', message: 'A confirmed allocation already exists. Contact the hostel administrator to request a room change.' });
    if (hostelTypeForGender(user.gender) !== user.hostelType || user.hostelType !== hostelType) {
      return res.status(409).json({ success: false, code: 'HOSTEL_SECTION_MISMATCH', message: 'Selected hostel section does not match the saved student registration.' });
    }

    const villa = await HostelVilla.findOne({ hostelType, name: preferredVilla }).lean();
    if (!isHostelPolicyCompatible(villa, hostelType, user.gender)) {
      return res.status(409).json({ success: false, code: 'HOSTEL_POLICY_MISMATCH', message: 'The selected villa is not configured for this student’s hostel section.' });
    }
    const room = await HostelRoom.findOne({ roomId: parsed.data.preferredRoom.toUpperCase(), hostelType, villa: preferredVilla }).select('roomId').lean();
    const [availability] = room ? await readRoomAvailability({ roomId: room.roomId }) : [];
    if (!availability?.availableBeds) return res.status(409).json({ success: false, code: 'ROOM_UNAVAILABLE', message: 'That room is full or unavailable. Select another room with a vacant bed.' });

    const updated = await User.updateOne({ _id: user._id, role: 'student', status: 'Pending Approval', hostelType }, {
      $set: {
        'studentRegistration.hostelType': hostelType,
        'studentRegistration.preferredVilla': preferredVilla,
        'studentRegistration.preferredRoom': room.roomId,
        allocationReviewStatus: 'Pending'
      },
      $unset: { allocationReviewReason: 1 }
    });
    if (updated.modifiedCount !== 1) return res.status(409).json({ success: false, code: 'REGISTRATION_CHANGED', message: 'The registration changed while the preference was being saved. Refresh and try again.' });
    return res.json({ success: true, message: user.status === 'Pending Approval' ? 'Room preference updated. Your registration remains pending approval.' : 'Room preference updated. Your approved registration still needs administrator allocation reconciliation.' });
  } catch (error) { return next(error); }
});

const passwordResetRequestSchema = z.object({
  role: z.enum(['student', 'warden']),
  registrationNumber: z.string().trim().min(1).max(80),
  newPassword: requestedPasswordSchema,
  confirmPassword: z.string().min(1).max(72)
}).strict().refine(data => data.newPassword === data.confirmPassword, {
  path: ['confirmPassword'],
  message: 'New password and confirmation do not match.'
});
const genericPasswordResetRequestMessage = 'If the account is eligible, the password reset request has been submitted for administrator review.';
router.post('/password-reset-requests', passwordResetRequestLimiter, async (req, res, next) => {
  const parsed = passwordResetRequestSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  if (getDatabaseState() !== 'connected') {
    return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Password reset requests are temporarily unavailable. Try again shortly.' });
  }
  try {
    const pendingPasswordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    const user = await User.findOne({
      role: parsed.data.role,
      registrationNumber: parsed.data.registrationNumber.toUpperCase(),
      isRemoved: { $ne: true },
      status: 'Approved',
      isActive: true
    }).select('_id role');
    let session;
    try {
      session = await mongoose.startSession();
      // Retry a simultaneous first submission that lost the unique pending-request race.
      for (let attempt = 0; ; attempt += 1) {
        try {
          await session.withTransaction(async () => {
            if (user) {
              const existing = await PasswordResetRequest.findOne({ user: user._id, status: 'Pending' }).session(session);
              if (existing) {
                // Advance monotonically even when two submissions arrive in the same millisecond.
                const updatedAt = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1));
                await PasswordResetRequest.updateOne({ _id: existing._id, status: 'Pending' }, {
                  $set: { pendingPasswordHash, updatedAt }
                }, { session, timestamps: false });
              } else {
                const [resetRequest] = await PasswordResetRequest.create([{
                  user: user._id,
                  role: user.role,
                  pendingPasswordHash
                }], { session });
                const administrators = await User.find({
                  role: 'admin', status: 'Approved', isActive: true, isRemoved: { $ne: true }
                }).select('_id').session(session).lean();
                if (administrators.length) {
                  await PortalNotification.create(administrators.map(admin => ({
                    recipient: admin._id,
                    kind: 'password-reset-request',
                    title: 'Password reset request',
                    body: 'A student or sub-warden password reset request is awaiting review.',
                    passwordResetRequest: resetRequest._id
                  })), { session, ordered: true });
                }
              }
            }
            await AuditLog.create([{
              ...(user ? { target: user._id } : {}),
              action: 'password-reset-requested',
              metadata: { role: parsed.data.role, accountMatched: Boolean(user) }
            }], { session });
          });
          break;
        } catch (error) {
          if (error?.code !== 11000 || attempt >= 2) throw error;
        }
      }
    } finally { await session?.endSession(); }
    return res.status(202).json({ success: true, message: genericPasswordResetRequestMessage });
  } catch (error) {
    return next(error);
  }
});

const adminRecoverySchema = z.object({
  registrationNumber: z.string().trim().min(1).max(80),
  recoveryKey: z.string().min(32).max(72)
}).strict();
router.post('/admin-recovery/verify', passwordResetRequestLimiter, async (req, res, next) => {
  const parsed = adminRecoverySchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  if (getDatabaseState() !== 'connected') {
    return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Administrator recovery is temporarily unavailable. Try again shortly.' });
  }
  try {
    const admin = await User.findOne({
      role: 'admin',
      registrationNumber: parsed.data.registrationNumber.toUpperCase(),
      isRemoved: { $ne: true },
      status: 'Approved',
      isActive: true
    }).select('+adminRecoveryKeyHash');
    const keyHash = admin?.adminRecoveryKeyHash || await dummyAdminRecoveryHashPromise;
    const keyMatches = await bcrypt.compare(parsed.data.recoveryKey, keyHash);
    if (!admin || !admin.adminRecoveryKeyHash || !keyMatches) {
      return res.status(401).json({ success: false, code: 'INVALID_RECOVERY_DETAILS', message: 'Administrator identifier or recovery key is incorrect.' });
    }
    const resetAuthorization = await issueAdminResetAuthorization(admin);
    return res.json({ success: true, resetAuthorization, message: 'Administrator recovery key verified. Create a new password to finish recovery.' });
  } catch (error) { return next(error); }
});

const resetPasswordSchema = z.object({
  resetAuthorization: z.string().min(32).max(200),
  newPassword: recoveryPasswordSchema
}).strict();
router.post('/reset-password', passwordResetAttemptLimiter, async (req, res, next) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  const tokenHash = crypto.createHash('sha256').update(parsed.data.resetAuthorization).digest('hex');
  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  let session;
  try {
    session = await mongoose.startSession();
    let consumed = false;
    await session.withTransaction(async () => {
      // A retried transaction must report only its own committed outcome.
      consumed = false;
      const reset = await PasswordResetToken.findOneAndUpdate({
        tokenHash,
        purpose: 'admin-key',
        expiresAt: { $gt: new Date() },
        consumedAt: null
      }, { $set: { consumedAt: new Date() } }, { new: true, session });
      if (!reset) return;
      const user = await User.findOneAndUpdate(
        {
          _id: reset.user,
          role: 'admin',
          isRemoved: { $ne: true },
          status: 'Approved',
          isActive: true
        },
        { $set: { passwordHash }, $inc: { tokenVersion: 1 } },
        { new: true, session }
      );
      if (!user) return;
      await PasswordResetToken.deleteMany({ user: reset.user }, { session });
      consumed = true;
    });
    if (!consumed) return res.status(400).json({ success: false, message: 'This administrator reset authorization is invalid, expired, or already used.' });
    res.clearCookie('seusl_session', cookieOptions());
    return res.json({ success: true, message: 'Password updated successfully.' });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema
}).strict();
router.post('/change-password', requireAuth, async (req, res, next) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message, fieldErrors: parsed.error.flatten().fieldErrors });
  let session;
  try {
    // Keep the exact persisted version (including a missing legacy field) for
    // the conditional write; lean avoids applying a model default to it.
    const user = await User.findById(req.user._id).select('+passwordHash +tokenVersion').lean();
    if (!user) return res.status(401).json({ success: false, message: 'Authentication required.' });
    if (user.status !== 'Approved' || !user.isActive || user.isRemoved ||
        (user.tokenVersion ?? 0) !== (req.user.tokenVersion ?? 0)) {
      return res.status(409).json({ success: false, code: 'PASSWORD_CHANGE_CONFLICT', message: 'Account security state changed. Sign in again before changing your password.' });
    }
    if (!await bcrypt.compare(parsed.data.currentPassword, user.passwordHash)) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect.', fieldErrors: { currentPassword: 'Current password is incorrect.' } });
    }
    if (await bcrypt.compare(parsed.data.newPassword, user.passwordHash)) {
      return res.status(400).json({ success: false, message: 'Choose a new password that is different from your current password.', fieldErrors: { newPassword: 'Choose a new password that is different from your current password.' } });
    }
    const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const updated = await User.updateOne({
        _id: user._id,
        passwordHash: user.passwordHash,
        tokenVersion: user.tokenVersion === undefined ? { $exists: false } : user.tokenVersion,
        status: 'Approved', isActive: true, isRemoved: { $ne: true }
      }, { $set: { passwordHash }, $inc: { tokenVersion: 1 } }, { session });
      if (updated.modifiedCount !== 1) {
        throw Object.assign(new Error('Account security state changed. Sign in again before changing your password.'), { code: 'PASSWORD_CHANGE_CONFLICT' });
      }
      await PasswordResetToken.deleteMany({ user: user._id }, { session });
    });
    res.clearCookie('seusl_session', cookieOptions());
    return res.json({ success: true, message: 'Password changed. Sign in again with your new password.' });
  } catch (error) {
    if (error?.code === 'PASSWORD_CHANGE_CONFLICT') return res.status(409).json({ success: false, code: error.code, message: error.message });
    return next(error);
  }
  finally { await session?.endSession(); }
});

router.post('/login', loginLimiter, async (req, res, next) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return validationError(res, parsed.error);
  if (getDatabaseState() !== 'connected') {
    return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Authentication is temporarily unavailable. Please try again shortly.' });
  }
  const { role, registrationNumber, password } = parsed.data;
  const normalizedRole = roles[role];
  try {
    const user = await User.findOne({ registrationNumber: registrationNumber.trim().toUpperCase(), role: normalizedRole }).select('+passwordHash +tokenVersion');
    const hash = user?.passwordHash || await dummyHashPromise;
    const passwordMatches = await bcrypt.compare(password, hash);
    if (!user || !passwordMatches) return res.status(401).json({ success: false, message: 'Registration number or password is incorrect.' });
    if (user.status === 'Pending Approval') return res.status(403).json({ success: false, code: 'PENDING_APPROVAL', message: 'Your registration is awaiting administrator approval.' });
    if (user.status === 'Rejected') return res.status(403).json({ success: false, code: 'REGISTRATION_REJECTED', message: 'This registration was not approved. Contact the hostel office.' });
    if (user.isRemoved || user.status === 'Suspended' || !user.isActive) return res.status(403).json({ success: false, code: 'ACCOUNT_INACTIVE', message: 'This account is inactive. Contact the hostel office.' });
    if (user.role !== 'admin' && !['male', 'female'].includes(user.hostelType)) return res.status(403).json({ success: false, code: 'HOSTEL_ASSIGNMENT_REQUIRED', message: 'This legacy account needs an explicit hostel assignment before portal access can be enabled.' });
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      return res.status(503).json({ success: false, code: 'AUTH_NOT_CONFIGURED', message: 'Authentication is not configured on the server.' });
    }
    const token = jwt.sign({ sub: user.id, role: user.role, ver: user.tokenVersion ?? 0 }, process.env.JWT_SECRET, {
      expiresIn: '8h', issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web'
    });
    user.lastLoginAt = new Date();
    await user.save();
    res.cookie('seusl_session', token, cookieOptions());
    return res.json({ success: true, user: safeUser(user), redirectTo: `/${user.role === 'warden' ? 'warden' : user.role}/dashboard` });
  } catch (error) { return next(error); }
});

router.post('/logout', (_req, res) => {
  res.clearCookie('seusl_session', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
  return res.json({ success: true });
});

router.get('/me', requireAuth, (req, res) => res.json({ success: true, user: safeUser(req.user) }));

export default router;
