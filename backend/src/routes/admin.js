import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import User from '../models/User.js';
import HostelVilla from '../models/HostelVilla.js';
import HostelRoom from '../models/HostelRoom.js';
import Allocation from '../models/Allocation.js';
import AuditLog from '../models/AuditLog.js';
import PasswordResetRequest from '../models/PasswordResetRequest.js';
import PasswordResetToken from '../models/PasswordResetToken.js';
import ContactMessage from '../models/ContactMessage.js';
import WardenRoom from '../models/WardenRoom.js';
import HostelPaymentSetting from '../models/HostelPaymentSetting.js';
import { cancelAnnualFeeObligation, configuredAcademicYear, ensureDefaultPaymentSettings, initializeAnnualFeeModels, syncAnnualFeeObligation } from '../services/annualFees.js';
import { hostelTypeForGender, isHostelPolicyCompatible } from '../services/hostelSections.js';
import { readRoomAvailability, allocationConflict } from '../services/roomAvailability.js';
import { deliverPendingWardenMessages } from '../services/wardenMessageDelivery.js';
import { getDatabaseState } from '../config/database.js';

const router = Router();
const villaNames = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const statusValues = ['Pending Approval', 'Approved', 'Rejected', 'Suspended'];
const pageQuery = query => ({
  page: Math.max(1, Number.parseInt(query.page, 10) || 1),
  limit: Math.min(100, Math.max(1, Number.parseInt(query.limit, 10) || 25))
});
const safeSearch = value => String(value || '').trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wardenContactSchema = z.object({
  phone: z.string().trim().min(7).max(30).regex(/^\+?[0-9][0-9\s().-]{5,28}$/, 'Enter a valid contact telephone number.'),
  hostelType: z.enum(['male', 'female']),
  assignedVilla: z.enum(villaNames),
  publicPhoneApproved: z.boolean()
});
const paymentSettingIdentity = z.object({
  academicYear: z.string().regex(/^\d{4}\/\d{4}$/, 'Academic year must use YYYY/YYYY format.')
    .refine(value => { const [start, end] = value.split('/').map(Number); return end === start + 1; }, 'Academic year must contain consecutive years.'),
  hostelType: z.enum(['male', 'female']),
  villa: z.enum(villaNames),
  roomType: z.enum(['Quad', 'Double', 'Single'])
});
const paymentSettingInput = paymentSettingIdentity.extend({
  annualRoomFee: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
}).strict();

function standardCapacityFor(villa, roomType) {
  if (villa === 'Villa 5' && roomType === 'Double') return 2;
  if (villa === 'Villa 5' && roomType === 'Single') return 1;
  if (villa !== 'Villa 5' && roomType === 'Quad') return 4;
  return null;
}

function validatePaymentSettingInput(input) {
  const standardCapacity = standardCapacityFor(input.villa, input.roomType);
  if (!standardCapacity) return 'The selected room type is not valid for this villa.';
  if (input.annualRoomFee % standardCapacity !== 0) return 'Annual room fee must divide evenly by standard room capacity.';
  return null;
}

router.use(requireAuth, requireRole('admin'));

router.get('/payment-settings', async (req, res, next) => {
  const academicYear = req.query.academicYear ? String(req.query.academicYear) : configuredAcademicYear();
  const parsedYear = z.string().regex(/^\d{4}\/\d{4}$/).safeParse(academicYear);
  if (!parsedYear.success) return res.status(400).json({ success: false, message: 'Academic year must use YYYY/YYYY format.' });
  const [start, end] = academicYear.split('/').map(Number);
  if (end !== start + 1) return res.status(400).json({ success: false, message: 'Academic year must contain consecutive years.' });
  try {
    await ensureDefaultPaymentSettings(academicYear);
    const settings = await HostelPaymentSetting.find({ academicYear }).sort({ hostelType: 1, villa: 1, roomType: 1 }).lean();
    return res.json({ success: true, academicYear, settings });
  } catch (error) { return next(error); }
});

router.put('/payment-settings', async (req, res, next) => {
  const parsed = paymentSettingInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  const validationMessage = validatePaymentSettingInput(parsed.data);
  if (validationMessage) return res.status(400).json({ success: false, message: validationMessage });
  const { academicYear, hostelType, villa, roomType, annualRoomFee } = parsed.data;
  const standardCapacity = standardCapacityFor(villa, roomType);
  const filter = { academicYear, hostelType, villa, roomType };
  const update = {
    $set: { annualRoomFee, standardCapacity, updatedBy: req.user._id },
    $setOnInsert: { ...filter, createdBy: req.user._id }
  };
  try {
    await HostelPaymentSetting.init();
    let setting;
    try {
      setting = await HostelPaymentSetting.findOneAndUpdate(filter, update, {
        new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true
      }).lean();
    } catch (error) {
      // A concurrent upsert may win the unique key between the match and insert.
      if (error?.code !== 11000) throw error;
      setting = await HostelPaymentSetting.findOneAndUpdate(filter, {
        $set: { annualRoomFee, standardCapacity, updatedBy: req.user._id }
      }, { new: true, runValidators: true }).lean();
    }
    return res.json({ success: true, message: 'Payment setting saved.', setting });
  } catch (error) {
    if (error?.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: error.errors?.annualRoomFee?.message || 'Payment setting validation failed.' });
    }
    return next(error);
  }
});

router.get('/password-reset-requests', async (_req, res, next) => {
  try {
    const requests = await PasswordResetRequest.find({ status: 'Pending' })
      .sort({ requestedAt: 1 })
      .populate('user', 'fullName registrationNumber role email phone hostelType assignedVilla status isActive isRemoved')
      .lean();
    return res.json({ success: true, requests });
  } catch (error) { return next(error); }
});

const passwordResetReviewSchema = z.object({
  decision: z.enum(['Approved', 'Rejected']),
  verificationNote: z.string().trim().min(8).max(500),
  expectedUpdatedAt: z.iso.datetime()
}).strict();
router.patch('/password-reset-requests/:id', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid password reset request identifier.' });
  const parsed = passwordResetReviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  let session;
  try {
    session = await User.startSession();
    let result;
    await session.withTransaction(async () => {
      const request = await PasswordResetRequest.findOne({
        _id: req.params.id,
        status: 'Pending',
        updatedAt: new Date(parsed.data.expectedUpdatedAt)
      }).select('+pendingPasswordHash').session(session);
      if (!request) {
        result = { status: 409, message: 'This password reset request changed, was already reviewed, or is no longer available. Refresh and verify the current request before retrying.' };
        return;
      }
      const user = parsed.data.decision === 'Approved'
        ? await User.findOne({
          _id: request.user,
          role: request.role,
          status: 'Approved',
          isActive: true,
          isRemoved: { $ne: true }
        }).session(session)
        : await User.findById(request.user).session(session);
      if (parsed.data.decision === 'Approved' && (!user || !request.pendingPasswordHash)) {
        result = { status: 409, message: 'The account is no longer eligible for password recovery. No changes were made.' };
        return;
      }
      const reviewedAt = new Date();
      if (parsed.data.decision === 'Approved') {
        const passwordUpdate = await User.updateOne({ _id: user._id, status: 'Approved', isActive: true, isRemoved: { $ne: true } }, {
          $set: { passwordHash: request.pendingPasswordHash },
          $inc: { tokenVersion: 1 }
        }, { session });
        if (passwordUpdate.modifiedCount !== 1) {
          result = { status: 409, message: 'The account changed during review. Refresh the request and verify eligibility before retrying.' };
          return;
        }
      }
      const requestUpdate = await PasswordResetRequest.updateOne({ _id: request._id, status: 'Pending', updatedAt: new Date(parsed.data.expectedUpdatedAt) }, {
        $set: {
          status: parsed.data.decision,
          reviewedAt,
          reviewedBy: req.user._id,
          reviewNote: parsed.data.verificationNote
        },
        $unset: { pendingPasswordHash: 1 }
      }, { session });
      if (requestUpdate.modifiedCount !== 1) {
        const error = new Error('The password reset request changed during review.');
        error.code = 'PASSWORD_RESET_REVIEW_CONFLICT';
        throw error;
      }
      if (parsed.data.decision === 'Approved') {
        await PasswordResetToken.deleteMany({ user: user._id }, { session });
      }
      await AuditLog.create([{
        actor: req.user._id,
        target: request.user,
        action: parsed.data.decision === 'Approved' ? 'password-reset-request-approved' : 'password-reset-request-rejected',
        metadata: { requestId: String(request._id) }
      }], { session });
      result = { status: 200, message: parsed.data.decision === 'Approved' ? 'Password reset request approved. The new password is active.' : 'Password reset request rejected.' };
    });
    if (result?.status !== 200) return res.status(result?.status || 409).json({ success: false, message: result?.message || 'The request could not be reviewed.' });
    return res.json({ success: true, message: result.message });
  } catch (error) {
    if (error?.code === 'PASSWORD_RESET_REVIEW_CONFLICT') {
      return res.status(409).json({ success: false, message: error.message });
    }
    return next(error);
  }
  finally { await session?.endSession(); }
});

router.get('/contact-messages', async (req, res, next) => {
  const id = req.query.id ? String(req.query.id) : undefined;
  if (id && !isValidObjectId(id)) return res.status(400).json({ success: false, message: 'Invalid contact message identifier.' });
  const status = req.query.status ? String(req.query.status) : undefined;
  if (status && !['New', 'Read', 'Resolved'].includes(status)) {
    return res.status(400).json({ success: false, message: 'Invalid contact message status filter.' });
  }
  const { page, limit } = pageQuery(req.query);
  const search = safeSearch(req.query.search);
  const filter = {};
  if (id) filter._id = id;
  if (status) filter.status = status;
  if (search) {
    filter.$or = ['fullName', 'email', 'subject', 'message'].map(field => ({
      [field]: { $regex: search, $options: 'i' }
    }));
  }
  try {
    const [messages, total] = await Promise.all([
      ContactMessage.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      ContactMessage.countDocuments(filter)
    ]);
    return res.json({
      success: true,
      messages,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    });
  } catch (error) { return next(error); }
});

router.patch('/contact-messages/:id/status', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid contact message identifier.' });
  const parsed = z.object({ status: z.enum(['Read', 'Resolved']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  const now = new Date();
  const update = parsed.data.status === 'Resolved'
    ? { status: 'Resolved', readAt: now, resolvedAt: now }
    : { status: 'Read', readAt: now, resolvedAt: null };
  try {
    const message = await ContactMessage.findByIdAndUpdate(req.params.id, update, {
      returnDocument: 'after', runValidators: true
    }).lean();
    if (!message) return res.status(404).json({ success: false, message: 'Contact message not found.' });
    return res.json({ success: true, message });
  } catch (error) { return next(error); }
});

router.delete('/contact-messages/:id', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid contact message identifier.' });
  try {
    const message = await ContactMessage.findByIdAndDelete(req.params.id).lean();
    if (!message) return res.status(404).json({ success: false, message: 'Contact message not found.' });
    return res.json({ success: true, message: 'Contact message deleted.' });
  } catch (error) { return next(error); }
});

router.get('/registrations', async (req, res, next) => {
  if (getDatabaseState() !== 'connected') {
    return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Registration records are temporarily unavailable. Please try again shortly.' });
  }
  try {
    const role = req.query.role ? String(req.query.role).toLowerCase() : undefined;
    const id = req.query.id ? String(req.query.id) : undefined;
    if (id && !isValidObjectId(id)) return res.status(400).json({ success: false, message: 'Invalid registration identifier.' });
    if (role && !['student', 'warden'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Role filter must be student or warden.' });
    }
    const status = req.query.status ? String(req.query.status) : 'Pending Approval';
    if (status !== 'all' && !statusValues.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid registration status filter.' });
    }
    const search = safeSearch(req.query.search);
    const hostelType = req.query.hostelType ? String(req.query.hostelType) : undefined;
    if (hostelType && !['male', 'female'].includes(hostelType)) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    const filter = { role: role ? { $eq: role } : { $in: ['student', 'warden'] } };
    if (id) filter._id = id;
    if (hostelType) filter.hostelType = hostelType;
    if (status !== 'all') filter.status = status;
    if (search) {
      const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { fullName: { $regex: safeSearch, $options: 'i' } },
        { registrationNumber: { $regex: safeSearch, $options: 'i' } }
      ];
    }
    const users = await User.find(filter)
      .select('fullName registrationNumber email phone address gender role hostelType status assignedVilla studentRegistration allocationReviewStatus allocationReviewReason createdAt reviewedAt reviewedBy rejectionReason')
      .populate('reviewedBy', 'fullName registrationNumber')
      .sort({ createdAt: -1 })
      .limit(250)
      .lean();
    return res.json({ success: true, registrations: users });
  } catch (error) { return next(error); }
});

router.get('/users', async (req, res, next) => {
  try {
    const role = String(req.query.role || 'student').toLowerCase();
    const status = String(req.query.status || 'all');
    const hostelType = req.query.hostelType ? String(req.query.hostelType) : undefined;
    if (!['student', 'warden'].includes(role)) return res.status(400).json({ success: false, message: 'Role must be student or warden.' });
    if (!['all', 'Pending Approval', 'Approved', 'Rejected', 'Suspended', 'Removed'].includes(status)) return res.status(400).json({ success: false, message: 'Invalid status filter.' });
    if (hostelType && !['male', 'female'].includes(hostelType)) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    const { page, limit } = pageQuery(req.query);
    const filter = { role, ...(hostelType ? { hostelType } : {}) };
    if (status === 'Removed') filter.isRemoved = true;
    else {
      filter.isRemoved = { $ne: true };
      if (status !== 'all') filter.status = status;
      if (status === 'Approved') filter.isActive = true;
    }
    const query = safeSearch(req.query.search);
    if (query) filter.$or = [{ fullName: { $regex: query, $options: 'i' } }, { registrationNumber: { $regex: query, $options: 'i' } }];
    const [total, users] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter).select('fullName registrationNumber gender hostelType status isActive isRemoved phone address email assignedVilla publicPhoneApproved studentRegistration allocationReviewStatus allocationReviewReason createdAt removedAt').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean()
    ]);
    const activeIds = users.map(user => user._id);
    const allocations = await Allocation.find({ student: { $in: activeIds }, status: 'Active' }).select('student hostelType villa building floor roomId roomNumber bedNumber allocatedAt').lean();
    const byStudent = new Map(allocations.map(allocation => [String(allocation.student), allocation]));
    const wardenRooms = role === 'warden' ? await WardenRoom.find({ warden: { $in: activeIds }, active: true }).select('warden roomNumber').lean() : [];
    const roomByWarden = new Map(wardenRooms.map(room => [String(room.warden), room.roomNumber]));
    const roomRequests = users.filter(user => user.hostelType && user.studentRegistration?.preferredRoom).map(user => ({ hostelType: user.hostelType, roomId: user.studentRegistration.preferredRoom }));
    const preferredRooms = roomRequests.length ? await HostelRoom.find({ $or: roomRequests }).select('hostelType roomId villa building floor roomNumber').lean() : [];
    const roomByKey = new Map(preferredRooms.map(room => [`${room.hostelType}:${room.roomId}`, room]));
    return res.json({ success: true, users: users.map(user => ({ ...user, allocation: byStudent.get(String(user._id)) || null, wardenRoom: roomByWarden.has(String(user._id)) ? { roomNumber: roomByWarden.get(String(user._id)) } : null, preferredRoomDetail: roomByKey.get(`${user.hostelType}:${user.studentRegistration?.preferredRoom}`) || null })), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
});

router.patch('/users/:id/warden-contact', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid warden identifier.' });
  const parsed = wardenContactSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  let session;
  try {
    session = await User.startSession();
    let result;
    await session.withTransaction(async () => {
      const warden = await User.findOne({
        _id: req.params.id, role: 'warden', status: 'Approved', isActive: true, isRemoved: { $ne: true }
      }).session(session);
      if (!warden) { result = { kind: 'not-found' }; return; }
      if (hostelTypeForGender(warden.gender) !== parsed.data.hostelType) {
        result = { kind: 'invalid-hostel' };
        return;
      }
      Object.assign(warden, parsed.data, {
        wardenVillaKey: `${parsed.data.hostelType}:${parsed.data.assignedVilla}`
      });
      await warden.save({ session });
      await WardenRoom.updateOne(
        { warden: warden._id },
        { $unset: { warden: '' } },
        { session }
      );
      const room = await WardenRoom.findOneAndUpdate({
        hostelType: parsed.data.hostelType,
        villa: parsed.data.assignedVilla,
        active: true
      }, {
        $set: { warden: warden._id, assignedBy: req.user._id }
      }, { new: true, runValidators: true, session });
      if (!room) throw new Error('Dedicated warden room is not initialized for this villa.');
      await deliverPendingWardenMessages(warden, session);
      result = {
        kind: 'updated',
        warden: {
          id: warden.id,
          fullName: warden.fullName,
          phone: warden.phone,
          hostelType: warden.hostelType,
          assignedVilla: warden.assignedVilla,
          roomNumber: room.roomNumber,
          publicPhoneApproved: warden.publicPhoneApproved
        }
      };
    });
    if (result?.kind === 'not-found') return res.status(404).json({ success: false, message: 'Approved active warden not found.' });
    if (result?.kind === 'invalid-hostel') return res.status(400).json({ success: false, message: 'The assigned hostel type must match the warden’s registered gender.' });
    return res.json({
      success: true,
      message: 'Warden assignment, dedicated room, and public contact settings updated.',
      warden: result.warden
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ success: false, message: 'Another warden is already assigned to this hostel and villa.' });
    return next(error);
  } finally { await session?.endSession(); }
});

router.patch('/registrations/:id/reconsider', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid registration identifier.' });
  if (getDatabaseState() !== 'connected') return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Registration review is temporarily unavailable. No changes were made.' });
  let session;
  try {
    session = await User.startSession();
    await AuditLog.init();
    let result;
    await session.withTransaction(async () => {
      const student = await User.findOne({ _id: req.params.id, role: 'student', status: 'Rejected', isRemoved: { $ne: true } }).session(session);
      if (!student) { result = { kind: 'not-reconsiderable' }; return; }
      student.status = 'Pending Approval';
      const previousRejection = { reason: student.rejectionReason || null, reviewedAt: student.reviewedAt || null, reviewedBy: student.reviewedBy || null };
      student.isActive = false;
      student.reviewedAt = undefined;
      student.reviewedBy = undefined;
      student.rejectionReason = undefined;
      student.allocationReviewStatus = 'Pending';
      student.allocationReviewReason = undefined;
      await student.save({ session });
      await AuditLog.create([{ actor: req.user._id, target: student._id, action: 'registration-reconsidered', metadata: { hostelType: student.hostelType, previousRejection } }], { session });
      result = { kind: 'reconsidered', student };
    });
    if (result?.kind === 'not-reconsiderable') return res.status(409).json({ success: false, message: 'Only rejected, non-removed student registrations can be reconsidered.' });
    return res.json({ success: true, message: 'Registration restored to Pending Approval. Review the saved room preference before approving.', registration: { id: result.student.id, status: result.student.status } });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.patch('/students/:id/remove', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid student identifier.' });
  if (getDatabaseState() !== 'connected') return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Student removal is temporarily unavailable. No changes were made.' });
  let session;
  try {
    session = await User.startSession();
    await AuditLog.init();
    await initializeAnnualFeeModels();
    let result;
    await session.withTransaction(async () => {
      const student = await User.findOne({ _id: req.params.id, role: 'student', isRemoved: { $ne: true } }).session(session);
      if (!student) { result = { kind: 'not-removable' }; return; }
      const allocation = await Allocation.findOne({ student: student._id, status: 'Active' }).session(session);
      if (allocation) {
        const released = await Allocation.updateOne({ _id: allocation._id, status: 'Active' }, { $set: { status: 'Released', releasedAt: new Date() } }, { session });
        if (released.modifiedCount !== 1) throw Object.assign(new Error('Allocation changed while removal was being processed.'), { code: 'ALLOCATION_CHANGED' });
        const room = await HostelRoom.updateOne({ _id: allocation.room, occupiedBeds: { $gt: 0 } }, { $inc: { occupiedBeds: -1 } }, { session });
        if (room.modifiedCount !== 1) throw Object.assign(new Error('Room occupancy could not be safely released.'), { code: 'OCCUPANCY_INVARIANT' });
      }
      await cancelAnnualFeeObligation({ student: student._id, session });
      student.isRemoved = true;
      student.isActive = false;
      student.status = 'Suspended';
      student.removedAt = new Date();
      student.removedBy = req.user._id;
      student.allocationReviewStatus = 'Not Required';
      student.allocationReviewReason = undefined;
      await student.save({ session });
      await AuditLog.create([{ actor: req.user._id, target: student._id, action: 'student-removed', metadata: { hostelType: student.hostelType, releasedAllocation: Boolean(allocation) } }], { session });
      result = { kind: 'removed', student, allocation };
    });
    if (result?.kind === 'not-removable') return res.status(409).json({ success: false, message: 'Student is already removed or does not exist.' });
    return res.json({ success: true, message: 'Student access was deactivated and the active bed, if any, was released.', removedStudent: { id: result.student.id, registrationNumber: result.student.registrationNumber }, releasedAllocation: Boolean(result.allocation) });
  } catch (error) {
    if (allocationConflict(error) || ['ALLOCATION_CHANGED', 'OCCUPANCY_INVARIANT'].includes(error?.code)) return res.status(409).json({ success: false, code: error.code === 'OCCUPANCY_INVARIANT' ? 'OCCUPANCY_REVIEW_REQUIRED' : 'ALLOCATION_CHANGED', message: 'Allocation or occupancy requires review. No removal changes were committed.' });
    return next(error);
  }
  finally { await session?.endSession(); }
});

router.get('/students/reconciliation', async (_req, res, next) => {
  try {
    const students = await User.find({ role: 'student', status: 'Approved', isActive: true, isRemoved: { $ne: true } })
      .select('fullName registrationNumber gender hostelType phone address email studentRegistration allocationReviewStatus allocationReviewReason createdAt').sort({ createdAt: 1 }).limit(250).lean();
    const active = await Allocation.find({ student: { $in: students.map(user => user._id) }, status: 'Active' }).select('student').lean();
    const allocated = new Set(active.map(item => String(item.student)));
    return res.json({ success: true, students: students.filter(student => !allocated.has(String(student._id))) });
  } catch (error) { return next(error); }
});

const reconciliationPreferenceSchema = z.object({
  hostelType: z.enum(['male', 'female']),
  preferredVilla: z.enum(villaNames),
  preferredRoom: z.string().trim().min(3).max(40)
});
router.patch('/students/:id/reconciliation-preference', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid student identifier.' });
  const parsed = reconciliationPreferenceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (getDatabaseState() !== 'connected') return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Preference review is temporarily unavailable. No changes were made.' });
  let session, result;
  try {
    session = await User.startSession();
    await AuditLog.init();
    await session.withTransaction(async () => {
      const student = await User.findOne({ _id: req.params.id, role: 'student', status: 'Approved', isActive: true, isRemoved: { $ne: true } }).session(session);
      if (!student) { result = { kind: 'not-eligible' }; return; }
      if (await Allocation.exists({ student: student._id, status: 'Active' }).session(session)) { result = { kind: 'already-allocated' }; return; }
      const { hostelType, preferredVilla, preferredRoom } = parsed.data;
      if (hostelTypeForGender(student.gender) !== hostelType) { result = { kind: 'gender-conflict' }; return; }
      const saved = student.studentRegistration || {};
      const previousSection = student.hostelType || saved.hostelType || null;
      const sectionConflict = (student.hostelType && student.hostelType !== hostelType) || (saved.hostelType && saved.hostelType !== hostelType);
      const legacySectionMissing = !student.hostelType || !saved.hostelType;
      const preferenceConflict = !legacySectionMissing && ((saved.preferredVilla && saved.preferredVilla !== preferredVilla) || (saved.preferredRoom && saved.preferredRoom !== preferredRoom));
      if (sectionConflict || preferenceConflict) {
        result = { kind: 'existing-preference-conflict' }; return;
      }
      const villa = await HostelVilla.findOne({ hostelType, name: preferredVilla }).session(session);
      if (!isHostelPolicyCompatible(villa, hostelType, student.gender)) { result = { kind: 'villa-conflict' }; return; }
      const room = await HostelRoom.findOne({ roomId: preferredRoom.toUpperCase(), hostelType, villa: preferredVilla }).session(session);
      if (!room) { result = { kind: 'room-not-found' }; return; }
      const [availability] = await readRoomAvailability({ roomId: room.roomId }, session);
      if (!availability?.availableBeds) { result = { kind: 'room-full' }; return; }
      student.hostelType = hostelType;
      student.studentRegistration = { ...saved, hostelType, preferredVilla, preferredRoom: room.roomId };
      student.allocationReviewStatus = 'Pending';
      student.allocationReviewReason = undefined;
      await student.save({ session });
      await AuditLog.create([{ actor: req.user._id, target: student._id, action: 'reconciliation-preference-set', metadata: {
        hostelType, preferredVilla, preferredRoom: room.roomId,
        previousHostelType: previousSection,
        previousVilla: saved.preferredVilla || null, previousRoom: saved.preferredRoom || null
      } }], { session });
      result = { kind: 'saved', student };
    });
    const errors = {
      'not-eligible': [409, 'Only active approved students can have a reconciliation preference set.'],
      'already-allocated': [409, 'Student already has an active allocation.'],
      'gender-conflict': [409, 'Selected hostel section does not match the student’s gender.'],
      'existing-preference-conflict': [409, 'Existing hostel or room preference conflicts with this selection. No existing preference was overwritten.'],
      'villa-conflict': [409, 'Selected villa is not configured for this hostel and gender.'],
      'room-not-found': [409, 'Selected room is not in the chosen hostel and villa.'],
      'room-full': [409, 'Selected room is full. Choose a room with an available bed.']
    };
    if (errors[result?.kind]) return res.status(errors[result.kind][0]).json({ success: false, code: result.kind === 'room-full' ? 'ROOM_UNAVAILABLE' : 'RECONCILIATION_REVIEW_REQUIRED', message: errors[result.kind][1] });
    return res.json({ success: true, message: 'The administrator-confirmed preference was saved. No bed has been assigned yet; use Validate & allocate to complete reconciliation.' });
  } catch (error) {
    if (allocationConflict(error)) return res.status(409).json({ success: false, code: 'ALLOCATION_CHANGED', message: 'Another request changed this allocation or room. Refresh and try again.' });
    return next(error);
  }
  finally { await session?.endSession(); }
});

router.post('/students/:id/reconcile-allocation', async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid student identifier.' });
  if (getDatabaseState() !== 'connected') return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Allocation reconciliation is temporarily unavailable. No changes were made.' });
  let session, result;
  try {
    session = await User.startSession();
    await AuditLog.init();
    await initializeAnnualFeeModels();
    await session.withTransaction(async () => {
      const student = await User.findOne({ _id: req.params.id, role: 'student', status: 'Approved', isActive: true, isRemoved: { $ne: true } }).session(session);
      if (!student) { result = { kind: 'not-eligible' }; return; }
      if (await Allocation.exists({ student: student._id, status: 'Active' }).session(session)) { result = { kind: 'already-allocated' }; return; }
      const reviewRequired = async (kind, reason) => {
        student.allocationReviewStatus = 'Review Required';
        student.allocationReviewReason = reason;
        await student.save({ session });
        result = { kind, reason };
      };
      const preference = student.studentRegistration;
      if (!['male', 'female'].includes(student.hostelType) || preference?.hostelType !== student.hostelType || !preference?.preferredRoom || !preference?.preferredVilla) {
        await reviewRequired('invalid-preference', 'Student hostel or saved room preference is incomplete or inconsistent.'); return;
      }
      const room = await HostelRoom.findOne({ roomId: preference.preferredRoom, hostelType: student.hostelType }).session(session);
      if (!room || room.villa !== preference.preferredVilla) { await reviewRequired('invalid-preference', 'The saved preferred room is not part of the student’s saved hostel and villa.'); return; }
      const villa = await HostelVilla.findOne({ hostelType: student.hostelType, name: room.villa }).session(session);
      if (!isHostelPolicyCompatible(villa, student.hostelType, student.gender)) { await reviewRequired('invalid-preference', 'The preferred villa is not configured for the student’s gender and hostel section.'); return; }
      const [availability] = await readRoomAvailability({ roomId: room.roomId }, session);
      const bedNumber = availability?.availableBedNumbers[0];
      if (!bedNumber) { await reviewRequired('room-full', 'The preferred room is full or its allocation data needs review.'); return; }
      // Keep the counter update in the allocation transaction, without repairing
      // historical drift by overwriting it with a separately calculated count.
      const occupancy = await HostelRoom.updateOne({ _id: room._id, occupiedBeds: room.occupiedBeds, $expr: { $lt: ['$occupiedBeds', '$capacity'] } }, { $inc: { occupiedBeds: 1 } }, { session });
      if (occupancy.matchedCount !== 1) { await reviewRequired('room-raced', 'Room occupancy changed during reconciliation. Refresh and try again.'); return; }
      const [allocation] = await Allocation.create([{ hostelType: student.hostelType, student: student._id, room: room._id, roomId: room.roomId, villa: room.villa, building: room.building, floor: room.floor, roomNumber: room.roomNumber, bedNumber, allocatedBy: req.user._id }], { session });
      await syncAnnualFeeObligation({ student, allocation, room, session });
      student.allocationReviewStatus = 'Allocated';
      student.allocationReviewReason = undefined;
      await student.save({ session });
      await AuditLog.create([{ actor: req.user._id, target: student._id, action: 'allocation-reconciled', metadata: { hostelType: student.hostelType, roomId: room.roomId, bedNumber } }], { session });
      result = { kind: 'allocated', allocation };
    });
    if (result?.kind === 'not-eligible') return res.status(409).json({ success: false, message: 'Only active, approved students without removal status can be reconciled.' });
    if (result?.kind === 'already-allocated') return res.status(409).json({ success: false, message: 'Student already has an active allocation.' });
    if (result?.kind === 'invalid-preference' || result?.kind === 'room-full' || result?.kind === 'room-raced') return res.status(409).json({ success: false, code: result.kind === 'room-full' ? 'ROOM_UNAVAILABLE' : 'ALLOCATION_REVIEW_REQUIRED', message: result.reason });
    return res.json({ success: true, message: `Allocation reconciled to ${result.allocation.villa}, ${result.allocation.roomId}, bed ${result.allocation.bedNumber}.`, allocation: { hostelType: result.allocation.hostelType, villa: result.allocation.villa, roomId: result.allocation.roomId, bedNumber: result.allocation.bedNumber, allocatedAt: result.allocation.allocatedAt } });
  } catch (error) {
    if (allocationConflict(error)) return res.status(409).json({ success: false, code: 'ALLOCATION_CHANGED', message: 'Another request changed this allocation or room. Refresh and try again.' });
    return next(error);
  }
  finally { await session?.endSession(); }
});

const reviewSchema = z.object({
  status: z.enum(['Approved', 'Rejected']),
  rejectionReason: z.string().trim().max(500).optional()
});

router.patch('/registrations/:id/review', async (req, res, next) => {
  req.apiOperation = 'review student or warden registration';
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid registration identifier.' });
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (getDatabaseState() !== 'connected') {
    return res.status(503).json({ success: false, code: 'DATABASE_UNAVAILABLE', message: 'Registration review is temporarily unavailable. No changes were made; please try again shortly.' });
  }
  let session;
  let outcome;
  try {
    req.apiStage = 'start registration review transaction';
    session = await User.startSession();
    req.apiStage = 'initialize registration review indexes';
    await AuditLog.init();
    await initializeAnnualFeeModels();
    await session.withTransaction(async () => {
      req.apiStage = 'load pending registration';
      const registration = await User.findOne({ _id: req.params.id, role: { $in: ['student', 'warden'] } }).session(session);
      if (!registration) { outcome = { kind: 'not-found' }; return; }
      if (registration.status !== 'Pending Approval') { outcome = { kind: 'already-reviewed', status: registration.status }; return; }

      if (!['male', 'female'].includes(registration.hostelType)) {
        outcome = { kind: 'legacy-assignment-required' };
        return;
      }
      if (registration.role === 'warden' && !registration.assignedVilla) {
        outcome = { kind: 'legacy-assignment-required' };
        return;
      }

      if (parsed.data.status === 'Rejected') {
        req.apiStage = 'save rejected registration';
        registration.status = 'Rejected';
        registration.isActive = false;
        registration.reviewedAt = new Date();
        registration.reviewedBy = req.user._id;
        registration.rejectionReason = parsed.data.rejectionReason || '';
        registration.allocationReviewStatus = 'Not Required';
        registration.allocationReviewReason = undefined;
        if (registration.role === 'warden') {
          registration.wardenVillaKey = undefined;
          await WardenRoom.updateOne({ warden: registration._id }, { $unset: { warden: '' } }, { session });
        }
        await registration.save({ session });
        req.apiStage = 'write registration rejection audit log';
        await AuditLog.create([{ actor: req.user._id, target: registration._id, action: 'registration-rejected', metadata: { role: registration.role, hostelType: registration.hostelType, rejectionReason: registration.rejectionReason } }], { session });
        outcome = { kind: 'reviewed', registration };
        return;
      }

      let allocation = null;
      if (registration.role === 'student') {
        req.apiStage = 'load preferred room';
        const preference = registration.studentRegistration;
        const room = preference?.hostelType === registration.hostelType && preference?.preferredRoom
          ? await HostelRoom.findOne({ roomId: preference.preferredRoom, hostelType: registration.hostelType }).session(session)
          : null;
        let reviewReason = '';
        if (!room || room.villa !== preference?.preferredVilla) {
          reviewReason = 'Room unavailable — review required. The preferred room is not available in the room catalog.';
        } else {
          req.apiStage = 'validate preferred hostel villa';
          const hostel = await HostelVilla.findOne({ hostelType: registration.hostelType, name: room.villa }).session(session);
          if (!isHostelPolicyCompatible(hostel, registration.hostelType, registration.gender)) {
            reviewReason = 'Room unavailable — review required. The requested hostel villa is not configured for this hostel section.';
          } else {
            req.apiStage = 'calculate preferred room availability';
            const [availability] = await readRoomAvailability({ roomId: room.roomId }, session);
            const bedNumber = availability?.availableBedNumbers[0];
            if (!bedNumber) {
              reviewReason = 'Room unavailable — review required. The preferred room has no vacant beds.';
            } else {
              req.apiStage = 'reserve preferred room bed';
              const updatedRoom = await HostelRoom.updateOne(
                { _id: room._id, occupiedBeds: { $lt: room.capacity } },
                { $inc: { occupiedBeds: 1 } }, { session }
              );
              if (updatedRoom.modifiedCount !== 1) {
                reviewReason = 'Room unavailable — review required. Availability changed while this approval was being processed.';
              } else {
                req.apiStage = 'create student allocation';
                [allocation] = await Allocation.create([{
                  hostelType: registration.hostelType, student: registration._id, room: room._id, roomId: room.roomId, villa: room.villa,
                  building: room.building, floor: room.floor, roomNumber: room.roomNumber,
                  bedNumber, allocatedBy: req.user._id
                }], { session });
                req.apiStage = 'create annual fee obligation';
                await syncAnnualFeeObligation({ student: registration, allocation, room, session });
              }
            }
          }
        }
        if (reviewReason) {
          req.apiStage = 'save review-required registration';
          registration.allocationReviewStatus = 'Review Required';
          registration.allocationReviewReason = reviewReason;
          registration.isActive = false;
          await registration.save({ session });
          outcome = { kind: 'room-review-required', reason: reviewReason };
          return;
        }
        registration.allocationReviewStatus = 'Allocated';
        registration.allocationReviewReason = undefined;
      }

      registration.status = 'Approved';
      registration.isActive = true;
      registration.reviewedAt = new Date();
      registration.reviewedBy = req.user._id;
      registration.rejectionReason = undefined;
      req.apiStage = 'save approved registration';
      await registration.save({ session });
      if (registration.role === 'warden') {
        req.apiStage = 'assign dedicated warden room';
        const wardenRoom = await WardenRoom.findOneAndUpdate({
          hostelType: registration.hostelType,
          villa: registration.assignedVilla,
          active: true
        }, { $set: { warden: registration._id, assignedBy: req.user._id } }, { new: true, session });
        if (!wardenRoom) throw new Error('Dedicated warden room is not initialized for this villa.');
        await deliverPendingWardenMessages(registration, session);
      }
      req.apiStage = 'write registration approval audit log';
      await AuditLog.create([{ actor: req.user._id, target: registration._id, action: 'registration-approved', metadata: { role: registration.role, hostelType: registration.hostelType, roomId: allocation?.roomId || null, bedNumber: allocation?.bedNumber || null } }], { session });
      outcome = { kind: 'reviewed', registration, allocation };
    });

    if (outcome?.kind === 'not-found') return res.status(404).json({ success: false, message: 'Registration request not found.' });
    if (outcome?.kind === 'already-reviewed') return res.status(409).json({ success: false, message: `Only pending registrations can be reviewed. Current status: ${outcome.status}.` });
    if (outcome?.kind === 'legacy-assignment-required') return res.status(409).json({ success: false, code: 'HOSTEL_ASSIGNMENT_REQUIRED', message: 'This legacy registration has no confirmed hostel section. Assign its hostel and villa explicitly before review; no hostel has been inferred.' });
    if (outcome?.kind === 'room-review-required') {
      return res.status(409).json({ success: false, code: 'ROOM_REVIEW_REQUIRED', message: outcome.reason, registrationStatus: 'Pending Approval', allocationReviewStatus: 'Review Required' });
    }
    return res.json({
      success: true,
      message: outcome.allocation ? `Student approved and assigned to ${outcome.allocation.villa}, ${outcome.allocation.roomId}, bed ${outcome.allocation.bedNumber}.` : 'Registration approved.',
      registration: {
        id: outcome.registration.id,
        registrationNumber: outcome.registration.registrationNumber,
        role: outcome.registration.role,
        status: outcome.registration.status,
        reviewedAt: outcome.registration.reviewedAt,
        reviewedBy: req.user.id
      },
      allocation: outcome.allocation ? {
        hostelType: outcome.allocation.hostelType, villa: outcome.allocation.villa, building: outcome.allocation.building,
        roomId: outcome.allocation.roomId, bedNumber: outcome.allocation.bedNumber,
        allocatedAt: outcome.allocation.allocatedAt
      } : null
    });
  } catch (error) {
    if (error?.code === 11000 && await User.exists({ _id: req.params.id, role: 'warden' })) {
      return res.status(409).json({ success: false, message: 'A warden room or villa assignment is already reserved. Review the current approved assignments.' });
    }
    if (allocationConflict(error)) {
      await User.updateOne({ _id: req.params.id, role: 'student', status: 'Pending Approval' }, { $set: {
        allocationReviewStatus: 'Review Required',
        allocationReviewReason: 'Room unavailable — review required. Another approval occupied the final bed.'
      } });
      return res.status(409).json({ success: false, code: 'ROOM_REVIEW_REQUIRED', message: 'Room unavailable — review required. Another request occupied the final bed. The registration remains pending.' });
    }
    return next(error);
  } finally { await session?.endSession(); }
});

router.get('/hostels', async (_req, res, next) => {
  try {
    const hostels = await HostelVilla.find().sort({ name: 1 }).lean();
    return res.json({ success: true, hostels });
  } catch (error) { return next(error); }
});

const hostelConfigSchema = z.object({
  genderCategory: z.enum(['girls', 'boys']),
  wardenRegistrationCode: z.enum(['M', 'F'])
}).refine(data => data.genderCategory === 'boys' ? data.wardenRegistrationCode === 'M' : data.wardenRegistrationCode === 'F', {
  path: ['wardenRegistrationCode'], message: 'The warden registration prefix must match the hostel section.'
});

router.patch('/hostels/:hostelType/:name', async (req, res, next) => {
  if (!['male', 'female'].includes(req.params.hostelType)) return res.status(404).json({ success: false, message: 'Hostel section not found.' });
  if (!villaNames.includes(req.params.name)) return res.status(404).json({ success: false, message: 'Hostel not found.' });
  const parsed = hostelConfigSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (req.params.hostelType === 'male' && parsed.data.genderCategory !== 'boys' || req.params.hostelType === 'female' && parsed.data.genderCategory !== 'girls') {
    return res.status(400).json({ success: false, message: 'Hostel gender category cannot conflict with its hostel section.' });
  }
  try {
    const hostel = await HostelVilla.findOneAndUpdate(
      { hostelType: req.params.hostelType, name: req.params.name },
      parsed.data,
      { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
    return res.json({ success: true, hostel });
  } catch (error) { return next(error); }
});

export default router;
