import { Router } from 'express';
import mongoose from 'mongoose';
import { requireAuth, requireRole } from '../middleware/auth.js';
import HostelRoom from '../models/HostelRoom.js';
import { readRoomAvailability } from '../services/roomAvailability.js';
import Allocation from '../models/Allocation.js';
import User from '../models/User.js';
import HostelVilla from '../models/HostelVilla.js';
import WardenRoom from '../models/WardenRoom.js';
import MaintenanceComplaint from '../models/MaintenanceComplaint.js';
import PortalNotification from '../models/PortalNotification.js';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { applyConfiguredRoomFees, configuredAcademicYear, publicPaymentSettings } from '../services/annualFees.js';
import AnnualFeeObligation from '../models/AnnualFeeObligation.js';
import { createHash } from 'node:crypto';
import { normalizeComplaintPhoto, parseComplaintUpload } from '../services/complaintPhoto.js';
import { runComplaintAnalysis } from '../services/complaintAnalysis.js';
import { complaintCategories } from '../services/hostelAi.js';
import { getDatabaseState } from '../config/database.js';

const router = Router();
const validTypes = ['male', 'female'];
const selectedType = value => validTypes.includes(value) ? value : null;
const publicWardenContactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many warden contact lookups. Please try again later.' }
});

router.get('/public/wardens/contact-options', publicWardenContactLimiter, async (_req, res, next) => {
  try {
    const villas = await HostelVilla.find({ hostelType: { $in: validTypes } })
      .select('hostelType name').sort({ hostelType: 1, name: 1 }).lean();
    return res.json({
      success: true,
      options: villas.map(({ hostelType, name }) => ({ hostelType, villa: name }))
    });
  } catch (error) { return next(error); }
});

router.get('/public/wardens/contact', publicWardenContactLimiter, async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const hostelType = selectedType(String(req.query.hostelType || ''));
  const villaNumber = String(req.query.villa || '');
  if (!hostelType) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
  if (!/^[1-5]$/.test(villaNumber)) return res.status(400).json({ success: false, message: 'villa must be a number from 1 to 5.' });
  const villa = `Villa ${villaNumber}`;
  try {
    const assignedVilla = await HostelVilla.exists({ hostelType, name: villa });
    if (!assignedVilla) {
      return res.status(200).json({
        success: true,
        warden: null,
        message: 'This villa is not configured for the selected hostel type.'
      });
    }
    const warden = await User.findOne({
      role: 'warden',
      hostelType,
      assignedVilla: villa,
      status: 'Approved',
      isActive: true,
      isRemoved: { $ne: true },
      publicPhoneApproved: true,
      phone: { $type: 'string', $ne: '' }
    }).select('fullName phone hostelType assignedVilla').lean();
    const wardenRoom = warden ? await WardenRoom.findOne({
      hostelType,
      villa,
      warden: warden._id,
      active: true
    }).select('roomNumber').lean() : null;
    if (!warden || !wardenRoom) {
      return res.json({
        success: true,
        warden: null,
        message: 'Warden contact details are not available yet or have not been approved for public display.'
      });
    }
    return res.json({
      success: true,
      warden: {
        fullName: warden.fullName,
        phone: warden.phone,
        hostelType: warden.hostelType,
        villa: warden.assignedVilla,
        roomNumber: wardenRoom.roomNumber
      }
    });
  } catch (error) { return next(error); }
});

function requirePublicInventoryDatabase(_req, res, next) {
  if (getDatabaseState() !== 'connected') {
    return res.status(503).json({
      success: false,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Room and fee data are temporarily unavailable.'
    });
  }
  return next();
}

router.get('/public/rooms', requirePublicInventoryDatabase, async (req, res, next) => {
  try {
    const hostelType = req.query.hostelType ? selectedType(String(req.query.hostelType)) : null;
    if (req.query.hostelType && !hostelType) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    const inventory = await applyConfiguredRoomFees(await readRoomAvailability(hostelType ? { hostelType } : {}));
    if (!inventory.length) return res.status(503).json({ success: false, code: 'INVENTORY_NOT_PROVISIONED', message: 'Room inventory is not provisioned for this hostel. Contact the hostel administrator.' });
    return res.json({ success: true, rooms: inventory.filter(room => room.availableBeds > 0).map(room => ({
      roomId: room.roomId, hostelType: room.hostelType, villa: room.villa, building: room.building,
      floor: room.floor, roomNumber: room.roomNumber, roomType: room.roomType, capacity: room.capacity,
      annualRoomFee: room.annualRoomFee, occupiedBeds: room.occupiedBeds, availableBeds: room.availableBeds
    })) });
  } catch (error) { return next(error); }
});

router.get('/public/payment-settings', requirePublicInventoryDatabase, async (req, res, next) => {
  try {
    const settings = await publicPaymentSettings();
    return res.json({ success: true, academicYear: settings[0]?.academicYear, settings });
  } catch (error) { return next(error); }
});

router.get('/admin/rooms', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const hostelType = req.query.hostelType ? selectedType(String(req.query.hostelType)) : null;
    if (req.query.hostelType && !hostelType) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    const rooms = await applyConfiguredRoomFees(await readRoomAvailability(hostelType ? { hostelType } : {}));
    return res.json({ success: true, rooms });
  } catch (error) { return next(error); }
});

router.get('/warden/rooms', requireAuth, requireRole('warden'), async (req, res, next) => {
  try {
    if (!req.user.hostelType || !req.user.assignedVilla) return res.status(409).json({ success: false, message: 'This legacy warden account needs an explicit hostel and villa assignment.' });
    const rooms = await applyConfiguredRoomFees(await readRoomAvailability({ hostelType: req.user.hostelType, villa: req.user.assignedVilla }));
    return res.json({ success: true, hostelType: req.user.hostelType, villa: req.user.assignedVilla, rooms: rooms.map(room => ({ roomId: room.roomId, hostelType: room.hostelType, villa: room.villa, building: room.building, floor: room.floor, roomNumber: room.roomNumber, roomType: room.roomType, capacity: room.capacity, annualRoomFee: room.annualRoomFee, occupiedBeds: room.occupiedBeds, availableBeds: room.availableBeds })) });
  } catch (error) { return next(error); }
});

router.get('/admin/students', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const hostelType = req.query.hostelType ? selectedType(String(req.query.hostelType)) : null;
    if (req.query.hostelType && !hostelType) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    const students = await User.find({ role: 'student', status: 'Approved', isActive: true, isRemoved: { $ne: true }, ...(hostelType ? { hostelType } : {}) })
      .select('fullName registrationNumber gender hostelType phone address email status studentRegistration createdAt').sort({ fullName: 1 }).lean();
    const activeAllocations = await Allocation.find({ student: { $in: students.map(s => s._id) }, status: 'Active' }).select('student hostelType roomId villa building floor roomNumber bedNumber').lean();
    const byStudent = new Map(activeAllocations.map(a => [String(a.student), a]));
    return res.json({ success: true, students: students.map(s => ({ ...s, allocation: byStudent.get(String(s._id)) || null })) });
  } catch (error) { return next(error); }
});

router.get('/admin/dashboard/summary', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const hostelType = req.query.hostelType === 'all' || !req.query.hostelType ? null : selectedType(String(req.query.hostelType));
    if (req.query.hostelType && req.query.hostelType !== 'all' && !hostelType) return res.status(400).json({ success: false, message: 'hostelType must be all, male, or female.' });
    const studentTypeFilter = hostelType ? { hostelType } : {};
    const [totalRegisteredStudents, totalApprovedStudents, totalRegisteredWardens, totalApprovedWardens, roomTotals, confirmedAllocations, recentAllocations, allocatedStudentIds] = await Promise.all([
      User.countDocuments({ role: 'student', isRemoved: { $ne: true }, ...studentTypeFilter }), User.countDocuments({ role: 'student', status: 'Approved', isActive: true, isRemoved: { $ne: true }, ...studentTypeFilter }),
      User.countDocuments({ role: 'warden', isRemoved: { $ne: true }, ...studentTypeFilter }), User.countDocuments({ role: 'warden', status: 'Approved', isActive: true, isRemoved: { $ne: true }, ...studentTypeFilter }),
      readRoomAvailability(hostelType ? { hostelType } : {}),
      Allocation.countDocuments({ ...(hostelType ? { hostelType } : {}), status: 'Active' }),
      Allocation.find({ ...(hostelType ? { hostelType } : {}), status: 'Active' }).populate('student', 'fullName registrationNumber').sort({ allocatedAt: -1 }).limit(10).lean(),
      Allocation.distinct('student', { ...(hostelType ? { hostelType } : {}), status: 'Active' })
    ]);
    const studentsNeedingReconciliation = await User.countDocuments({ role: 'student', status: 'Approved', isActive: true, isRemoved: { $ne: true }, ...studentTypeFilter, _id: { $nin: allocatedStudentIds } });
    const totals = roomTotals.reduce((sum, room) => ({ rooms: sum.rooms + 1, capacity: sum.capacity + room.capacity, occupiedBeds: sum.occupiedBeds + room.occupiedBeds, availableBeds: sum.availableBeds + room.availableBeds }), { rooms: 0, capacity: 0, occupiedBeds: 0, availableBeds: 0 });
    return res.json({ success: true, summary: {
      hostelType: hostelType || 'all', totalRegisteredStudents, totalApprovedStudents,
      totalRegisteredWardens, totalApprovedWardens, totalRooms: totals.rooms,
      totalBeds: totals.capacity, occupiedBeds: totals.occupiedBeds,
      availableBeds: totals.availableBeds,
      confirmedAllocations, recentAllocations, studentsNeedingReconciliation
    } });
  } catch (error) {
    console.error('[api] Admin overview summary query failed.', {
      errorName: error?.name, mongoCode: error?.code, mongoCodeName: error?.codeName,
      message: String(error?.message || 'Unknown database error').replace(/mongodb(?:\+srv)?:\/\/\S+/gi, '[redacted connection string]').slice(0, 500)
    });
    return next(error);
  }
});

router.get('/admin/allocations', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const hostelType = req.query.hostelType ? selectedType(String(req.query.hostelType)) : null;
    if (req.query.hostelType && !hostelType) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1), limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const search = String(req.query.search || '').trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const filter = { status: 'Active', ...(hostelType ? { hostelType } : {}) };
    if (req.query.villa) filter.villa = String(req.query.villa);
    if (search) {
      const matchedUsers = await User.find({ role: 'student', $or: [{ fullName: { $regex: search, $options: 'i' } }, { registrationNumber: { $regex: search, $options: 'i' } }] }).select('_id').lean();
      filter.$or = [{ roomId: { $regex: search, $options: 'i' } }, { villa: { $regex: search, $options: 'i' } }, { student: { $in: matchedUsers.map(user => user._id) } }];
    }
    const [total, allocations] = await Promise.all([
      Allocation.countDocuments(filter),
      Allocation.find(filter).populate('student', 'fullName registrationNumber gender phone address email status isRemoved').sort({ hostelType: 1, villa: 1, roomId: 1, bedNumber: 1 }).skip((page - 1) * limit).limit(limit).lean()
    ]);
    return res.json({ success: true, allocations, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
});

const complaintStatuses = ['Pending', 'In Progress', 'Resolved'];
const complaintActionSchema = z.object({
  status: z.enum(complaintStatuses),
  actionNote: z.string().trim().max(1000).default(''),
  resolutionNote: z.string().trim().max(1000).default('')
}).strict();
const complaintListStatus = value => [...complaintStatuses, 'Open', 'Closed'].includes(value);

router.get('/admin/complaints', requireAuth, requireRole('admin'), async (req, res, next) => {
  req.apiOperation = 'admin-complaints-list';
  try {
    const filter = {};
    const hostelType = req.query.hostelType ? selectedType(String(req.query.hostelType)) : null;
    if (req.query.hostelType && !hostelType) return res.status(400).json({ success: false, message: 'hostelType must be male or female.' });
    if (hostelType) filter.hostelType = hostelType;
    if (req.query.villa) {
      if (!['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'].includes(String(req.query.villa))) return res.status(400).json({ success: false, message: 'Invalid villa filter.' });
      filter.villa = String(req.query.villa);
    }
    if (req.query.category) {
      if (!complaintCategories.includes(String(req.query.category))) return res.status(400).json({ success: false, message: 'Invalid complaint category.' });
      filter.category = String(req.query.category);
    }
    if (req.query.status && req.query.status !== 'all') {
      if (!complaintListStatus(String(req.query.status))) return res.status(400).json({ success: false, message: 'Invalid complaint status.' });
      filter.status = String(req.query.status);
    }
    if (req.query.complaint) {
      if (!mongoose.isValidObjectId(req.query.complaint)) return res.status(400).json({ success: false, message: 'Invalid complaint identifier.' });
      filter._id = req.query.complaint;
    }
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1), limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    req.apiStage = 'count and fetch admin complaints';
    const [total, complaints] = await Promise.all([
      MaintenanceComplaint.countDocuments(filter),
      MaintenanceComplaint.find(filter)
        .populate('student', 'fullName registrationNumber phone hostelType isRemoved')
        .populate('assignedWarden', 'fullName registrationNumber')
        .populate('updatedBy', 'fullName role')
        .populate('actionHistory.actor', 'fullName role')
        .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean()
    ]);
    return res.json({ success: true, complaints, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
});

async function updateComplaint(req, res, next, role) {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid complaint identifier.' });
  const parsed = complaintActionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  let session;
  try {
    session = await MaintenanceComplaint.startSession();
    let updated;
    let notFound = false;
    await session.withTransaction(async () => {
      const base = { _id: req.params.id };
      if (role === 'warden') Object.assign(base, {
        hostelType: req.user.hostelType,
        villa: req.user.assignedVilla
      });
      const complaint = await MaintenanceComplaint.findOne(base).session(session);
      if (!complaint) { notFound = true; return; }
      const statusChanged = complaint.status !== parsed.data.status;
      const notesChanged = complaint.actionNote !== parsed.data.actionNote || complaint.resolutionNote !== parsed.data.resolutionNote;
      if (!statusChanged && !notesChanged) { updated = complaint; return; }
      const now = new Date();
      const history = {
        actor: req.user._id, actorRole: role, status: parsed.data.status,
        actionNote: parsed.data.actionNote, resolutionNote: parsed.data.resolutionNote, createdAt: now
      };
      updated = await MaintenanceComplaint.findOneAndUpdate(
        { ...base, status: complaint.status, updatedAt: complaint.updatedAt },
        {
          $set: {
            status: parsed.data.status,
            actionNote: parsed.data.actionNote,
            resolutionNote: parsed.data.resolutionNote,
            updatedBy: req.user._id,
            resolvedAt: parsed.data.status === 'Resolved' ? (statusChanged ? now : complaint.resolvedAt || now) : null
          },
          $push: { actionHistory: history }
        },
        { new: true, runValidators: true, session }
      );
      if (!updated) throw Object.assign(new Error('Complaint was changed by another user. Refresh and retry.'), { status: 409 });
      if (statusChanged || notesChanged) {
        const title = !statusChanged || role === 'admin'
          ? 'Your complaint has been updated'
          : parsed.data.status === 'In Progress'
            ? 'Your complaint is now In Progress'
            : parsed.data.status === 'Resolved'
              ? 'Your complaint has been resolved'
              : 'Your complaint has been reopened';
        await PortalNotification.create([{
          recipient: complaint.student,
          kind: 'complaint-update',
          title,
          body: `Complaint ${String(complaint._id).slice(-6)} · ${parsed.data.status}`,
          complaint: complaint._id
        }], { session, ordered: true });
      }
    });
    if (notFound) return res.status(404).json({ success: false, message: 'Complaint not found in your authorized scope.' });
    return res.json({ success: true, complaint: updated });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
}

router.patch('/admin/complaints/:id/status', requireAuth, requireRole('admin'), (req, res, next) => updateComplaint(req, res, next, 'admin'));
router.patch('/warden/complaints/:id/status', requireAuth, requireRole('warden'), (req, res, next) => updateComplaint(req, res, next, 'warden'));

router.get('/warden/students', requireAuth, requireRole('warden'), async (req, res, next) => {
  try {
    const { hostelType, assignedVilla: villa } = req.user;
    if (!validTypes.includes(hostelType) || !villa) return res.status(409).json({ success: false, message: 'This legacy warden account needs an explicit hostel and villa assignment.' });
    const scope = { hostelType, villa, status: 'Active' };
    const allocations = await Allocation.find(scope).populate('student', 'fullName registrationNumber gender phone email address status studentRegistration hostelType').sort({ roomId: 1, bedNumber: 1 }).lean();
    const allocatedIds = (await Allocation.find({ hostelType, status: 'Active' }).distinct('student')).map(String);
    const pending = await User.find({ role: 'student', hostelType, status: 'Pending Approval', isRemoved: { $ne: true }, 'studentRegistration.hostelType': hostelType, 'studentRegistration.preferredVilla': villa })
      .select('fullName registrationNumber gender phone address email status studentRegistration hostelType createdAt').sort({ createdAt: -1 }).lean();
    const awaiting = await User.find({ role: 'student', hostelType, status: 'Approved', isActive: true, isRemoved: { $ne: true }, 'studentRegistration.hostelType': hostelType, 'studentRegistration.preferredVilla': villa, _id: { $nin: allocatedIds } })
      .select('fullName registrationNumber gender phone email address status studentRegistration hostelType').sort({ fullName: 1 }).lean();
    const awaitingRooms = await HostelRoom.find({ hostelType, villa, roomId: { $in: awaiting.map(s => s.studentRegistration?.preferredRoom).filter(Boolean) } }).select('roomId villa building floor').lean();
    const roomById = new Map(awaitingRooms.map(room => [room.roomId, room]));
    return res.json({ success: true, hostelType, villa, pendingRegistrations: pending, awaitingAllocation: awaiting.map(s => {
      const preferredRoom = s.studentRegistration?.preferredRoom, room = roomById.get(preferredRoom);
      return { ...s, villa, building: room?.building || '', floor: room?.floor, roomId: preferredRoom || '', bedNumber: '', allocationStatus: 'Awaiting allocation' };
    }), allocated: allocations.map(a => ({ ...a.student, hostelType: a.hostelType, villa: a.villa, building: a.building, floor: a.floor, roomId: a.roomId, bedNumber: a.bedNumber, allocationStatus: 'Allocated' })) });
  } catch (error) { return next(error); }
});

router.get('/warden/dashboard/summary', requireAuth, requireRole('warden'), async (req, res, next) => {
  try {
    const { hostelType, assignedVilla: villa } = req.user;
    if (!validTypes.includes(hostelType) || !villa) return res.status(409).json({ success: false, message: 'This warden account needs an explicit hostel and villa assignment.' });
    const allocations = await Allocation.find({ hostelType, villa, status: 'Active' }).select('student').lean();
    const allocatedIds = allocations.map(item => item.student);
    const studentScope = { role: 'student', hostelType, isRemoved: { $ne: true }, $or: [
      { 'studentRegistration.hostelType': hostelType, 'studentRegistration.preferredVilla': villa },
      { _id: { $in: allocatedIds } }
    ] };
    const [registeredStudents, approvedStudents, pendingRegistrations, rooms, maintenanceComplaints, wardenRoom] = await Promise.all([
      User.countDocuments(studentScope),
      User.countDocuments({ ...studentScope, status: 'Approved', isActive: true }),
      User.countDocuments({ ...studentScope, status: 'Pending Approval' }),
      readRoomAvailability({ hostelType, villa }),
      MaintenanceComplaint.countDocuments({ hostelType, villa, status: { $nin: ['Resolved', 'Closed'] } }),
      WardenRoom.findOne({ hostelType, villa, warden: req.user._id, active: true }).select('roomNumber').lean()
    ]);
    const totalBeds = rooms.reduce((sum, room) => sum + room.capacity, 0), occupiedBeds = rooms.reduce((sum, room) => sum + room.occupiedBeds, 0);
    return res.json({ success: true, summary: { hostelType, villa, wardenRoomNumber: wardenRoom?.roomNumber || null, registeredStudents, approvedStudents, pendingRegistrations, allocatedStudents: allocations.length, totalRooms: rooms.length, totalBeds, occupiedBeds, availableBeds: rooms.reduce((sum, room) => sum + room.availableBeds, 0), maintenanceComplaints } });
  } catch (error) { return next(error); }
});

router.get('/warden/complaints', requireAuth, requireRole('warden'), async (req, res, next) => {
  req.apiOperation = 'warden-complaints-list';
  try {
    const { hostelType, assignedVilla: villa } = req.user;
    if (!validTypes.includes(hostelType) || !villa) return res.status(409).json({ success: false, message: 'This warden account needs an explicit hostel and villa assignment.' });
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1), limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    req.apiStage = 'count and fetch assigned-villa complaints';
    const filter = { hostelType, villa };
    if (req.query.status && req.query.status !== 'all') {
      if (!complaintListStatus(String(req.query.status))) return res.status(400).json({ success: false, message: 'Invalid complaint status.' });
      filter.status = String(req.query.status);
    }
    if (req.query.category) {
      if (!complaintCategories.includes(String(req.query.category))) return res.status(400).json({ success: false, message: 'Invalid complaint category.' });
      filter.category = String(req.query.category);
    }
    if (req.query.complaint) {
      if (!mongoose.isValidObjectId(req.query.complaint)) return res.status(400).json({ success: false, message: 'Invalid complaint identifier.' });
      filter._id = req.query.complaint;
    }
    const [total, complaints] = await Promise.all([
      MaintenanceComplaint.countDocuments(filter),
      MaintenanceComplaint.find(filter)
        .populate('student', 'fullName registrationNumber phone isRemoved')
        .populate('assignedWarden', 'fullName registrationNumber')
        .populate('updatedBy', 'fullName role')
        .populate('actionHistory.actor', 'fullName role')
        .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean()
    ]);
    return res.json({ success: true, hostelType, villa, complaints, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { return next(error); }
});

const complaintSchema = z.object({
  category: z.enum(complaintCategories),
  subject: z.string().trim().min(3).max(150),
  description: z.string().trim().min(5).max(1500),
  aiOptIn: z.boolean().optional().default(false)
}).strict();
const complaintSubmissionKeySchema = z.string().uuid();

function sameComplaintSubmission(complaint, studentId, data) {
  return String(complaint.student) === String(studentId)
    && complaint.category === data.category
    && complaint.subject === data.subject
    && complaint.description === data.description
    && Boolean(complaint.aiOptIn) === data.aiOptIn
    && complaint.photoHash === data.photoHash;
}

async function findComplaintSubmissionReplay(idempotencyKey, studentId, data) {
  const existing = await MaintenanceComplaint.findOne({ submissionIdempotencyKey: idempotencyKey })
    .select('+submissionIdempotencyKey +photoHash')
    .lean();
  if (!existing) return null;
  if (!sameComplaintSubmission(existing, studentId, data)) {
    return { conflict: true };
  }
  return { complaint: existing };
}

router.get('/student/complaints', requireAuth, requireRole('student'), async (req, res, next) => {
  req.apiOperation = 'student-complaints-list';
  try {
    if (req.query.complaint && !mongoose.isValidObjectId(req.query.complaint)) return res.status(400).json({ success: false, message: 'Invalid complaint identifier.' });
    req.apiStage = 'fetch student complaints and action history';
    const complaints = await MaintenanceComplaint.find({
      student: req.user._id,
      ...(req.query.complaint ? { _id: req.query.complaint } : {})
    })
      .select('-aiAnalysis -aiReview')
      .populate('actionHistory.actor', 'fullName role')
      .sort({ createdAt: -1 }).limit(100).lean();
    return res.json({ success: true, complaints });
  } catch (error) { return next(error); }
});

router.post('/student/complaints', requireAuth, requireRole('student'), parseComplaintUpload, async (req, res, next) => {
  req.apiOperation = 'student-complaint-submit';
  const body = req.body;
  if (req.is('multipart/form-data') && (body?.aiOptIn === 'true' || body?.aiOptIn === 'false')) {
    body.aiOptIn = body.aiOptIn === 'true';
  }
  const parsed = complaintSchema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  const idempotencyKey = complaintSubmissionKeySchema.safeParse(req.get('Idempotency-Key'));
  if (!idempotencyKey.success) {
    return res.status(400).json({ success: false, message: 'A valid Idempotency-Key UUID is required.' });
  }
  const uploadedPhoto = req.file?.buffer;
  const data = {
    ...parsed.data,
    ...(uploadedPhoto && { photoHash: createHash('sha256').update(uploadedPhoto).digest('hex') })
  };
  try {
    req.apiStage = 'initialize complaint indexes';
    await MaintenanceComplaint.init();
    req.apiStage = 'check idempotent submission';
    const replay = await findComplaintSubmissionReplay(idempotencyKey.data, req.user._id, data);
    if (replay?.conflict) {
      return res.status(409).json({ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: 'This submission key was already used for a different complaint.' });
    }
    if (replay?.complaint) {
      const complaint = replay.complaint;
      return res.json({
        success: true,
        replayed: true,
        complaint: { id: String(complaint._id), category: complaint.category, subject: complaint.subject, status: complaint.status, createdAt: complaint.createdAt }
      });
    }
    req.apiStage = 'find active room allocation';
    const allocation = await Allocation.findOne({ student: req.user._id, hostelType: req.user.hostelType, status: 'Active' }).lean();
    if (!allocation) return res.status(409).json({ success: false, message: 'An active room allocation is required to submit a maintenance complaint.' });
    let photo;
    if (uploadedPhoto) {
      try {
        photo = await normalizeComplaintPhoto(uploadedPhoto);
      } catch (error) {
        if (error.code === 'PHOTO_PROCESSOR_UNAVAILABLE') return next(error);
        return res.status(400).json({ success: false, message: 'Choose a valid JPEG, PNG, or WebP photo of up to 16 megapixels.' });
      }
    }
    req.apiStage = 'find assigned warden';
    const warden = await User.findOne({
      role: 'warden', status: 'Approved', isActive: true, isRemoved: { $ne: true },
      hostelType: allocation.hostelType, assignedVilla: allocation.villa
    }).select('_id').lean();
    req.apiStage = 'find active administrators';
    const administrators = await User.find({ role: 'admin', status: 'Approved', isActive: true, isRemoved: { $ne: true } }).select('_id').lean();
    req.apiStage = 'start MongoDB transaction';
    const session = await MaintenanceComplaint.startSession();
    let complaint;
    try {
      await session.withTransaction(async () => {
        req.apiStage = 'save complaint';
        [complaint] = await MaintenanceComplaint.create([{
          ...data,
          ...(photo && { photo, hasPhoto: true }),
          submissionIdempotencyKey: idempotencyKey.data,
          student: req.user._id,
          hostelType: allocation.hostelType,
          villa: allocation.villa,
          roomId: allocation.roomId,
          building: allocation.building || '',
          floor: allocation.floor,
          roomNumber: allocation.roomNumber,
          assignedWarden: warden?._id,
          status: 'Pending'
        }], { session });
        req.apiStage = 'create complaint notifications';
        const notices = [
          ...(warden ? [{
            recipient: warden._id, kind: 'warden-complaint',
            title: 'New complaint received',
            body: `New complaint for ${allocation.villa}.`,
            complaint: complaint._id
          }] : []),
          ...administrators.map(admin => ({
            recipient: admin._id, kind: 'student-complaint',
            title: 'New student complaint',
            body: `New complaint for ${allocation.villa}.`,
            complaint: complaint._id
          }))
        ];
        if (notices.length) await PortalNotification.create(notices, { session, ordered: true });
      });
    } finally { await session.endSession(); }
    const result = { id: complaint.id, category: complaint.category, subject: complaint.subject, status: complaint.status, createdAt: complaint.createdAt };
    res.status(201).json({ success: true, complaint: result });
    if (data.aiOptIn) {
      // The saved complaint and its notifications do not depend on model availability.
      void runComplaintAnalysis({ _id: complaint._id }).catch(() => {
        console.warn('[complaints] Could not save automated analysis; staff can retry.');
      });
    }
  } catch (error) {
    if (error?.code === 11000 && error?.keyPattern?.submissionIdempotencyKey) {
      try {
        const replay = await findComplaintSubmissionReplay(idempotencyKey.data, req.user._id, data);
        if (replay?.complaint) {
          const complaint = replay.complaint;
          return res.json({
            success: true,
            replayed: true,
            complaint: { id: String(complaint._id), category: complaint.category, subject: complaint.subject, status: complaint.status, createdAt: complaint.createdAt }
          });
        }
        return res.status(409).json({ success: false, code: 'IDEMPOTENCY_KEY_REUSED', message: 'This submission key was already used for a different complaint.' });
      } catch (lookupError) {
        return next(lookupError);
      }
    }
    return next(error);
  }
});

router.get('/student/allocation', requireAuth, requireRole('student'), async (req, res, next) => {
  try {
    const allocation = await Allocation.findOne({ student: req.user._id, hostelType: req.user.hostelType, status: 'Active' }).populate('room', 'roomType capacity annualRoomFee').lean();
    return res.json({ success: true, allocation });
  } catch (error) { return next(error); }
});

router.get('/student/dashboard', requireAuth, requireRole('student'), async (req, res, next) => {
  try {
    const allocation = await Allocation.findOne({ student: req.user._id, hostelType: req.user.hostelType, status: 'Active' }).populate('room', 'roomType capacity annualRoomFee').lean();
    const obligation = allocation ? await AnnualFeeObligation.findOne({ student: req.user._id, academicYear: configuredAcademicYear() }).select('annualStudentFee').lean() : null;
    const annualPaymentAmount = obligation?.annualStudentFee ?? (allocation?.room?.annualRoomFee && allocation?.room?.capacity ? allocation.room.annualRoomFee / allocation.room.capacity : null);
    const allocationNotification = allocation ? `Your room is confirmed: ${allocation.hostelType} hostel, ${allocation.villa}, ${allocation.roomId}, bed ${allocation.bedNumber}.` : req.user.allocationReviewStatus === 'Review Required' ? `Room unavailable — review required. ${req.user.allocationReviewReason || ''}` : req.user.status === 'Approved' ? 'Your registration is approved. Room allocation is pending.' : 'Your registration is pending administrator approval.';
    return res.json({ success: true, profile: { fullName: req.user.fullName, registrationNumber: req.user.registrationNumber, hostelType: req.user.hostelType, gender: req.user.gender, email: req.user.email, phone: req.user.phone, address: req.user.address, status: req.user.status }, allocation, annualPaymentAmount, allocationNotification });
  } catch (error) { return next(error); }
});

export default router;
