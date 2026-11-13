import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireWardenAssignment } from '../middleware/auth.js';
import Allocation from '../models/Allocation.js';
import HostelRule from '../models/HostelRule.js';
import PortalNotification from '../models/PortalNotification.js';

const router = Router();
const villas = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const categories = ['Safety', 'Conduct', 'Facilities', 'Cleanliness', 'Visitors', 'Other'];
const ruleFields = {
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().min(5).max(3000),
  category: z.enum(categories),
  hostelType: z.enum(['male', 'female']).nullable().optional(),
  villa: z.enum(villas).nullable().optional(),
  published: z.boolean().optional(),
  important: z.boolean().optional()
};
const createRuleSchema = z.object(ruleFields).strict();
const updateRuleSchema = createRuleSchema.partial().refine(value => Object.keys(value).length > 0, 'At least one rule field is required.');

function scopeMatches(rule, hostelType, villa) {
  return (!rule.hostelType || rule.hostelType === hostelType) && (!rule.villa || rule.villa === villa);
}

async function notifyAffectedStudents(rule, session) {
  const studentIds = await Allocation.distinct('student', {
    status: 'Active',
    ...(rule.hostelType ? { hostelType: rule.hostelType } : {}),
    ...(rule.villa ? { villa: rule.villa } : {})
  }).session(session);
  if (!studentIds.length) return;
  await PortalNotification.create(studentIds.map(recipient => ({
    recipient,
    kind: 'hostel-rule',
    title: rule.important ? 'Important hostel rule published' : 'New hostel rule published',
    body: rule.title,
    rule: rule._id,
    ruleVersion: rule.notificationVersion
  })), { session, ordered: true });
}

router.get('/hostel-rules', requireAuth, requireWardenAssignment, async (req, res, next) => {
  try {
    let filter = {};
    if (req.user.role === 'student') {
      const allocation = await Allocation.findOne({
        student: req.user._id,
        hostelType: req.user.hostelType,
        status: 'Active'
      }).select('hostelType villa').lean();
      if (!allocation) return res.json({ success: true, rules: [] });
      filter = { published: true, $or: [{ hostelType: null }, { hostelType: allocation.hostelType }], $and: [{ $or: [{ villa: null }, { villa: allocation.villa }] }] };
    } else if (req.user.role === 'warden') {
      filter = {
        $or: [
          { published: true, $and: [{ $or: [{ hostelType: null }, { hostelType: req.user.hostelType }] }, { $or: [{ villa: null }, { villa: req.user.assignedVilla }] }] },
          { createdBy: req.user._id, hostelType: req.user.hostelType, villa: req.user.assignedVilla }
        ]
      };
    }
    const rules = await HostelRule.find(filter)
      .populate('createdBy', 'fullName role')
      .populate('updatedBy', 'fullName role')
      .sort({ updatedAt: -1 }).lean();
    return res.json({ success: true, rules });
  } catch (error) { return next(error); }
});

router.post('/hostel-rules', requireAuth, requireWardenAssignment, async (req, res, next) => {
  if (!['admin', 'warden'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'You do not have permission to create hostel rules.' });
  const parsed = createRuleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (parsed.data.villa && !parsed.data.hostelType && req.user.role === 'admin') {
    return res.status(400).json({ success: false, message: 'Select a hostel before selecting a specific villa.' });
  }
  if (req.user.role === 'warden' && (
    ('hostelType' in parsed.data && parsed.data.hostelType !== req.user.hostelType) ||
    ('villa' in parsed.data && parsed.data.villa !== req.user.assignedVilla)
  )) {
    return res.status(403).json({ success: false, message: 'Wardens may create rules only for their assigned hostel and villa.' });
  }
  const fields = req.user.role === 'warden'
    ? {
      ...parsed.data,
      hostelType: req.user.hostelType,
      villa: req.user.assignedVilla,
      published: true,
      important: false
    }
    : { ...parsed.data, hostelType: parsed.data.hostelType || null, villa: parsed.data.villa || null, published: parsed.data.published ?? true, important: parsed.data.important ?? false };
  let session;
  try {
    session = await mongoose.startSession();
    let rule;
    await session.withTransaction(async () => {
      [rule] = await HostelRule.create([{ ...fields, createdBy: req.user._id, updatedBy: req.user._id }], { session });
      if (rule.published) await notifyAffectedStudents(rule, session);
    });
    const populated = await HostelRule.findById(rule._id).populate('createdBy', 'fullName role').populate('updatedBy', 'fullName role').lean();
    return res.status(201).json({ success: true, rule: populated });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.patch('/hostel-rules/:id', requireAuth, requireWardenAssignment, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid hostel rule identifier.' });
  if (!['admin', 'warden'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'You do not have permission to edit hostel rules.' });
  const parsed = updateRuleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (req.user.role === 'warden' && ('hostelType' in parsed.data || 'villa' in parsed.data || 'published' in parsed.data || 'important' in parsed.data)) {
    return res.status(403).json({ success: false, message: 'Wardens cannot change rule scope, publication status, or importance.' });
  }
  let session;
  try {
    session = await mongoose.startSession();
    let rule;
    let forbidden = false;
    let invalidScope = false;
    await session.withTransaction(async () => {
      const filter = { _id: req.params.id };
      if (req.user.role === 'warden') Object.assign(filter, {
        createdBy: req.user._id,
        hostelType: req.user.hostelType,
        villa: req.user.assignedVilla
      });
      const current = await HostelRule.findOne(filter).session(session);
      if (!current) { forbidden = req.user.role === 'warden'; return; }
      const nextHostelType = 'hostelType' in parsed.data ? parsed.data.hostelType : current.hostelType;
      const nextVilla = 'villa' in parsed.data ? parsed.data.villa : current.villa;
      if (nextVilla && !nextHostelType) {
        invalidScope = true;
        return;
      }
      const updates = { ...parsed.data, updatedBy: req.user._id };
      if (req.user.role === 'admin') {
        if ('hostelType' in updates) updates.hostelType ||= null;
        if ('villa' in updates) updates.villa ||= null;
      }
      const meaningfulContentChange = ['title', 'description', 'category', 'hostelType', 'villa'].some(key =>
        key in parsed.data && String(parsed.data[key] ?? '') !== String(current[key] ?? '')
      );
      const isPublishedNow = (parsed.data.published ?? current.published) === true;
      const newlyPublished = parsed.data.published === true && !current.published;
      const importantPublishedChange = current.important && meaningfulContentChange;
      const shouldNotify = isPublishedNow && (newlyPublished || importantPublishedChange);
      if (shouldNotify) updates.notificationVersion = current.notificationVersion + 1;
      rule = await HostelRule.findOneAndUpdate(
        { ...filter, updatedAt: current.updatedAt },
        { $set: updates },
        { new: true, runValidators: true, session }
      );
      if (!rule) throw Object.assign(new Error('The rule changed while you were editing it. Refresh and retry.'), { status: 409 });
      if (shouldNotify) await notifyAffectedStudents(rule, session);
    });
    if (invalidScope) return res.status(400).json({ success: false, message: 'Select a hostel before selecting a specific villa.' });
    if (!rule && forbidden) return res.status(403).json({ success: false, message: 'Wardens may edit only their own rules in their assigned hostel and villa.' });
    if (!rule) return res.status(404).json({ success: false, message: 'Hostel rule not found.' });
    const populated = await HostelRule.findById(rule._id).populate('createdBy', 'fullName role').populate('updatedBy', 'fullName role').lean();
    return res.json({ success: true, rule: populated });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.delete('/hostel-rules/:id', requireAuth, requireWardenAssignment, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid hostel rule identifier.' });
  if (!['admin', 'warden'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'You do not have permission to delete hostel rules.' });
  try {
    const filter = { _id: req.params.id };
    if (req.user.role === 'warden') Object.assign(filter, {
      createdBy: req.user._id,
      hostelType: req.user.hostelType,
      villa: req.user.assignedVilla
    });
    const rule = await HostelRule.findOneAndDelete(filter);
    if (!rule && req.user.role === 'warden' && await HostelRule.exists({ _id: req.params.id })) {
      return res.status(403).json({ success: false, message: 'Wardens may delete only their own rules in their assigned hostel and villa.' });
    }
    if (!rule) return res.status(404).json({ success: false, message: 'Hostel rule not found.' });
    return res.json({ success: true, message: 'Hostel rule deleted.' });
  } catch (error) { return next(error); }
});

export default router;
