import { Router } from 'express';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import User from '../models/User.js';
import WardenRoom from '../models/WardenRoom.js';
import AnnualFeeObligation from '../models/AnnualFeeObligation.js';
import PasswordResetToken from '../models/PasswordResetToken.js';
import RegistrationNumberChangeRequest from '../models/RegistrationNumberChangeRequest.js';
import PortalNotification from '../models/PortalNotification.js';
import AuditLog from '../models/AuditLog.js';
import { adminNumberInput, eligibleAccount, handleProfileError, inputError, numberRequestInput, profileError,
  profileFields, profileInput, publicProfile, registrationNumberError, versionGuard } from '../services/profilePolicy.js';

const router = Router();
const writeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many profile updates. Try again later.' } });
const reauthLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many verification attempts. Try again later.' } });
const reviewInput = z.object({ decision: z.enum(['Approved', 'Rejected']), expectedUpdatedAt: z.iso.datetime() }).strict();
const listInput = z.object({ status: z.enum(['Pending', 'Approved', 'Rejected', 'All']).optional().default('All'),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1) }).strict();

async function readProfile(user) {
  const room = user.role === 'warden' ? await WardenRoom.findOne({ warden: user._id, active: true,
    hostelType: user.hostelType, villa: user.assignedVilla }).select('roomNumber').lean() : null;
  return publicProfile(user, room?.roomNumber || null);
}

async function changeNumber(user, number, session, pendingRequest, revokeSessions = false) {
  const updated = await User.findOneAndUpdate({
    _id: user._id, role: user.role, registrationNumber: user.registrationNumber, ...eligibleAccount,
    ...versionGuard(user.tokenVersion),
    ...(revokeSessions ? { passwordHash: user.passwordHash } : { registrationNumberChangeRequest: pendingRequest })
  }, { $set: { registrationNumber: number },
    ...(pendingRequest ? { $unset: { registrationNumberChangeRequest: 1 } } : {}),
    ...(revokeSessions ? { $inc: { tokenVersion: 1 } } : {})
  }, { new: true, runValidators: true, session }).select(`${profileFields} +tokenVersion`).lean();
  if (!updated) throw profileError('Account security state or registration number changed. Refresh and try again.');
  // Other domain records reference the stable user ObjectId. This is the only
  // mutable cached identifier. Immutable demo receipts remain historical snapshots.
  if (user.role === 'student') await AnnualFeeObligation.updateMany({ student: user._id }, { $set: { registrationNumber: number } }, { session, runValidators: true });
  if (revokeSessions) await PasswordResetToken.deleteMany({ user: user._id }, { session });
  return updated;
}

router.get('/profile', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findOne({ _id: req.user._id, ...eligibleAccount }).select(profileFields).lean();
    if (!user) throw profileError('Profile is no longer available.', 404);
    return res.json({ success: true, profile: await readProfile(user) });
  } catch (error) { return handleProfileError(error, res, next); }
});

router.patch('/profile', requireAuth, writeLimiter, async (req, res, next) => {
  const parsed = profileInput.safeParse(req.body);
  if (!parsed.success) return inputError(res, parsed.error);
  if (req.user.role === 'student' && !parsed.data.email.endsWith('@gmail.com')) {
    return res.status(400).json({ success: false, message: 'Student accounts require a Gmail address.', fieldErrors: { email: 'Student accounts require a Gmail address.' } });
  }
  const { expectedUpdatedAt, ...details } = parsed.data;
  try {
    const user = await User.findOneAndUpdate({ _id: req.user._id, role: req.user.role, ...eligibleAccount,
      ...versionGuard(req.user.tokenVersion), updatedAt: expectedUpdatedAt ? new Date(expectedUpdatedAt) : { $exists: false }
    }, { $set: details }, { new: true, runValidators: true }).select(profileFields).lean();
    if (!user) throw profileError('Your profile changed while you were editing. Reload it before saving again.');
    // No second database write after committing profile details: response errors
    // must not imply the update failed because an optional room lookup failed.
    return res.json({ success: true, profile: publicProfile(user), message: 'Your profile was updated.' });
  } catch (error) { return handleProfileError(error, res, next); }
});

router.get('/profile/registration-number-requests', requireAuth, requireRole('student', 'warden'), async (req, res, next) => {
  const parsed = listInput.safeParse(req.query);
  if (!parsed.success) return inputError(res, parsed.error);
  try {
    const filter = { user: req.user._id, ...(parsed.data.status === 'All' ? {} : { status: parsed.data.status }) };
    const [requests, total, pending] = await Promise.all([
      RegistrationNumberChangeRequest.find(filter).sort({ createdAt: -1 }).skip((parsed.data.page - 1) * 20).limit(20).lean(),
      RegistrationNumberChangeRequest.countDocuments(filter),
      RegistrationNumberChangeRequest.exists({ user: req.user._id, status: 'Pending' })
    ]);
    return res.json({ success: true, requests, hasPendingRequest: Boolean(pending), pagination: { page: parsed.data.page, total, totalPages: Math.ceil(total / 20) } });
  } catch (error) { return handleProfileError(error, res, next); }
});

router.post('/profile/registration-number-requests', requireAuth, requireRole('student', 'warden'), writeLimiter, async (req, res, next) => {
  const parsed = numberRequestInput.safeParse(req.body);
  if (!parsed.success) return inputError(res, parsed.error);
  let session;
  try {
    const { requestedRegistrationNumber: number, reason } = parsed.data;
    session = await mongoose.startSession();
    let request;
    await session.withTransaction(async () => {
      const user = await User.findOne({ _id: req.user._id, role: req.user.role, ...eligibleAccount,
        ...versionGuard(req.user.tokenVersion) }).select(`${profileFields} +registrationNumberChangeRequest`).session(session).lean();
      if (!user) throw profileError('Account security state changed. Sign in again.');
      const invalid = registrationNumberError(number, user);
      if (invalid) throw profileError(invalid, 400, 'requestedRegistrationNumber');
      if (number === user.registrationNumber) throw profileError('Choose a number different from your current registration number.', 400, 'requestedRegistrationNumber');
      if (await User.exists({ registrationNumber: number }).session(session)) throw profileError('This registration number is unavailable.', 409, 'requestedRegistrationNumber');
      const requestId = new mongoose.Types.ObjectId();
      // This account-document lock also prevents duplicate pending requests when
      // the new collection's supporting unique index has not yet been provisioned.
      const locked = await User.updateOne({ _id: user._id, registrationNumber: user.registrationNumber,
        ...eligibleAccount, ...versionGuard(req.user.tokenVersion), registrationNumberChangeRequest: null
      }, { $set: { registrationNumberChangeRequest: requestId } }, { session });
      if (locked.modifiedCount !== 1) throw profileError('A pending request already exists or your account changed. Refresh to view its status.');
      [request] = await RegistrationNumberChangeRequest.create([{
        _id: requestId, user: user._id, role: user.role, currentRegistrationNumber: user.registrationNumber,
        requestedRegistrationNumber: number, reason, status: 'Pending'
      }], { session });
      const administrators = await User.find({ role: 'admin', ...eligibleAccount }).select('_id').session(session).lean();
      if (administrators.length) await PortalNotification.create(administrators.map(admin => ({
        recipient: admin._id, kind: 'registration-number-change', registrationNumberChangeRequest: requestId,
        title: 'Registration number change request', body: 'A registration number change request is awaiting administrator review.'
      })), { session, ordered: true });
      await AuditLog.create([{ actor: user._id, target: user._id, action: 'registration-number-change-requested', metadata: { requestId: String(requestId) } }], { session });
    });
    return res.status(201).json({ success: true, request, message: 'Your request is pending administrator approval. Your registration number has not changed.' });
  } catch (error) { return handleProfileError(error, res, next); }
  finally { await session?.endSession(); }
});

router.get('/admin/registration-number-requests', requireAuth, requireRole('admin'), async (req, res, next) => {
  const parsed = listInput.safeParse(req.query);
  if (!parsed.success) return inputError(res, parsed.error);
  try {
    const filter = parsed.data.status === 'All' ? {} : { status: parsed.data.status };
    const [requests, total] = await Promise.all([
      RegistrationNumberChangeRequest.find(filter).populate('user', 'fullName registrationNumber role').sort({ createdAt: -1 }).skip((parsed.data.page - 1) * 20).limit(20).lean(),
      RegistrationNumberChangeRequest.countDocuments(filter)
    ]);
    return res.json({ success: true, requests, pagination: { page: parsed.data.page, total, totalPages: Math.ceil(total / 20) } });
  } catch (error) { return handleProfileError(error, res, next); }
});

router.patch('/admin/registration-number-requests/:id', requireAuth, requireRole('admin'), writeLimiter, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid request identifier.' });
  const parsed = reviewInput.safeParse(req.body);
  if (!parsed.success) return inputError(res, parsed.error);
  let session;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      const request = await RegistrationNumberChangeRequest.findOne({ _id: req.params.id, status: 'Pending', updatedAt: new Date(parsed.data.expectedUpdatedAt) }).session(session).lean();
      if (!request) throw profileError('This request changed or was already reviewed. Refresh before deciding.');
      const user = await User.findById(request.user).select(`${profileFields} +tokenVersion +registrationNumberChangeRequest`).session(session).lean();
      if (!user || user.role !== request.role || !['student', 'warden'].includes(user.role)) throw profileError('The account is no longer available for this request.');
      if (parsed.data.decision === 'Approved') {
        if (user.registrationNumber !== request.currentRegistrationNumber) throw profileError('The account registration number has changed. Reject this request and ask for a new one.');
        const invalid = registrationNumberError(request.requestedRegistrationNumber, user);
        if (invalid) throw profileError(invalid, 409);
        if (await User.exists({ registrationNumber: request.requestedRegistrationNumber, _id: { $ne: user._id } }).session(session)) throw profileError('The requested registration number is no longer available.');
        await changeNumber(user, request.requestedRegistrationNumber, session, request._id);
      } else {
        const unlocked = await User.updateOne({ _id: user._id, registrationNumberChangeRequest: request._id }, { $unset: { registrationNumberChangeRequest: 1 } }, { session });
        if (unlocked.modifiedCount !== 1) throw profileError('This account request changed. Refresh before deciding.');
      }
      result = await RegistrationNumberChangeRequest.findOneAndUpdate({ _id: request._id, status: 'Pending', updatedAt: request.updatedAt }, {
        $set: { status: parsed.data.decision, reviewedBy: req.user._id, reviewedAt: new Date() }
      }, { new: true, runValidators: true, session }).lean();
      if (!result) throw profileError('This request was processed concurrently. Refresh its status.');
      await PortalNotification.create([{ recipient: user._id, kind: 'registration-number-change', registrationNumberChangeRequest: request._id,
        title: `Registration number change ${parsed.data.decision.toLowerCase()}`,
        body: parsed.data.decision === 'Approved' ? `Your registration number is now ${request.requestedRegistrationNumber}. Use it for future logins.` : 'Your registration number change request was rejected. Your current number remains unchanged.'
      }], { session });
      await AuditLog.create([{ actor: req.user._id, target: user._id,
        action: parsed.data.decision === 'Approved' ? 'registration-number-change-approved' : 'registration-number-change-rejected',
        metadata: { requestId: String(request._id), previousRegistrationNumber: request.currentRegistrationNumber, requestedRegistrationNumber: request.requestedRegistrationNumber }
      }], { session });
    });
    return res.json({ success: true, request: result, message: `Registration number change request ${parsed.data.decision.toLowerCase()}.` });
  } catch (error) { return handleProfileError(error, res, next); }
  finally { await session?.endSession(); }
});

router.patch('/profile/registration-number', requireAuth, requireRole('admin'), reauthLimiter, async (req, res, next) => {
  const parsed = adminNumberInput.safeParse(req.body);
  if (!parsed.success) return inputError(res, parsed.error);
  let session;
  try {
    const user = await User.findOne({ _id: req.user._id, role: 'admin', ...eligibleAccount }).select(`${profileFields} +passwordHash +tokenVersion`).lean();
    if (!user || (user.tokenVersion ?? 0) !== (req.user.tokenVersion ?? 0)) throw profileError('Account security state changed. Sign in again.');
    if (!await bcrypt.compare(parsed.data.currentPassword, user.passwordHash)) throw profileError('Current password is incorrect.', 400, 'currentPassword');
    if (parsed.data.registrationNumber === user.registrationNumber) throw profileError('Choose a different registration number.', 400, 'registrationNumber');
    const invalid = registrationNumberError(parsed.data.registrationNumber, user);
    if (invalid) throw profileError(invalid, 400, 'registrationNumber');
    session = await mongoose.startSession();
    let updated, token;
    await session.withTransaction(async () => {
      if (await User.exists({ registrationNumber: parsed.data.registrationNumber, _id: { $ne: user._id } }).session(session)) throw profileError('This registration number is unavailable.', 409, 'registrationNumber');
      updated = await changeNumber(user, parsed.data.registrationNumber, session, null, true);
      await AuditLog.create([{ actor: user._id, target: user._id, action: 'admin-registration-number-changed',
        metadata: { previousRegistrationNumber: user.registrationNumber, registrationNumber: updated.registrationNumber } }], { session });
      token = jwt.sign({ sub: String(updated._id), role: 'admin', ver: updated.tokenVersion }, process.env.JWT_SECRET,
        { expiresIn: '8h', issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web' });
    });
    res.cookie('seusl_session', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 8 * 60 * 60 * 1000 });
    return res.json({ success: true, profile: publicProfile(updated), message: 'Your registration number was updated. Other sessions were signed out.' });
  } catch (error) { return handleProfileError(error, res, next); }
  finally { await session?.endSession(); }
});

export default router;
