import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import Allocation from '../models/Allocation.js';
import Announcement from '../models/Announcement.js';
import PortalNotification from '../models/PortalNotification.js';
import User from '../models/User.js';
import { rateLimit } from 'express-rate-limit';
import { visibleAnnouncementQuery, announcementIsVisibleToUser } from '../services/announcementVisibility.js';

const router = Router();
const announcementInput = z.object({
  title: z.string().trim().min(3).max(150),
  content: z.string().trim().min(1).max(5000),
  targetAudience: z.enum(['all', 'students', 'wardens']),
  hostelType: z.enum(['male', 'female']).optional(),
  villa: z.enum(['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5']).optional()
}).strict();
const announcementLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many announcement changes. Please try again later.' }
});

async function notificationRecipients(announcement, author) {
  const roles = author.role === 'warden'
    ? ['student']
    : announcement.targetAudience === 'all'
      ? ['student', 'warden']
      : announcement.targetAudience === 'students' ? ['student'] : ['warden'];
  const base = { role: { $in: roles }, status: 'Approved', isActive: true, isRemoved: { $ne: true } };
  const users = await User.find(base).select('_id role hostelType assignedVilla').lean();

  const studentAllocations = new Map();
  const studentIds = users
    .filter(user => user.role === 'student')
    .map(user => user._id);
  if (studentIds.length) {
    const allocations = await Allocation.find({
      student: { $in: studentIds },
      status: 'Active'
    }).select('student hostelType villa').lean();
    for (const allocation of allocations) {
      studentAllocations.set(String(allocation.student), allocation);
    }
  }

  const eligible = users.filter(user => {
    if (user.role === 'warden') {
      return announcementIsVisibleToUser(announcement, user, null);
    }
    const allocation = studentAllocations.get(String(user._id));
    return announcementIsVisibleToUser(announcement, user, allocation);
  });

  return [...new Map(eligible.map(user => [String(user._id), user._id])).values()];
}

router.get('/announcements', requireAuth, async (req, res, next) => {
  try {
    const allocation = req.user.role === 'student'
      ? await Allocation.findOne({ student: req.user._id, status: 'Active' }).select('hostelType villa').lean()
      : null;
    const announcements = await Announcement.find(visibleAnnouncementQuery(req.user, allocation))
      .populate('author', 'fullName role')
      .sort({ createdAt: -1 }).lean();
    return res.json({ success: true, announcements });
  } catch (error) { return next(error); }
});

router.post('/announcements', requireAuth, requireRole('admin', 'warden'), announcementLimiter, async (req, res, next) => {
  const parsed = announcementInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (parsed.data.villa && !parsed.data.hostelType) {
    return res.status(400).json({ success: false, message: 'A hostel type is required when targeting one villa.' });
  }
  if (req.user.role === 'warden' && (
    !req.user.hostelType || !req.user.assignedVilla ||
    parsed.data.targetAudience !== 'students' ||
    (parsed.data.hostelType && parsed.data.hostelType !== req.user.hostelType) ||
    (parsed.data.villa && parsed.data.villa !== req.user.assignedVilla)
  )) {
    return res.status(403).json({ success: false, message: 'Wardens may announce only to students in their assigned hostel and villa.' });
  }
  let session;
  try {
    const data = req.user.role === 'warden'
      ? { ...parsed.data, targetAudience: 'students', hostelType: req.user.hostelType, villa: req.user.assignedVilla }
      : parsed.data;
    session = await Announcement.startSession();
    let announcement;
    await session.withTransaction(async () => {
      [announcement] = await Announcement.create([{
        ...data, author: req.user._id, authorRole: req.user.role
      }], { session });
      const recipients = await notificationRecipients(announcement, req.user);
      if (recipients.length) {
        await PortalNotification.bulkWrite(recipients.map(recipient => ({
          updateOne: {
            filter: { recipient, announcement: announcement._id, kind: 'announcement' },
            update: { $setOnInsert: {
              recipient, announcement: announcement._id, kind: 'announcement',
              title: announcement.title,
              body: `Published ${announcement.createdAt.toLocaleString()}.`
            } },
            upsert: true
          }
        })), { session });
      }
    });
    await announcement.populate('author', 'fullName role');
    return res.status(201).json({ success: true, announcement: announcement.toObject() });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.patch('/announcements/:id', requireAuth, requireRole('admin', 'warden'), announcementLimiter, async (req, res, next) => {
  if (req.user.role !== 'admin') return res.status(403).json({ success: false, message: 'Wardens cannot edit announcements.' });
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid announcement identifier.' });
  const parsed = announcementInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (parsed.data.villa && !parsed.data.hostelType) return res.status(400).json({ success: false, message: 'A hostel type is required when targeting one villa.' });
  let session;
  try {
    session = await Announcement.startSession();
    let announcement;
    await session.withTransaction(async () => {
      const { hostelType, villa, ...editableFields } = parsed.data;
      const update = {
        $set: {
          ...editableFields,
          ...(hostelType ? { hostelType } : {}),
          ...(villa ? { villa } : {})
        },
        $unset: {
          ...(!hostelType ? { hostelType: 1 } : {}),
          ...(!villa ? { villa: 1 } : {})
        }
      };
      announcement = await Announcement.findByIdAndUpdate(req.params.id, update, {
        new: true, runValidators: true, session
      }).populate('author', 'fullName role');
      if (announcement) {
        const recipients = await notificationRecipients(announcement, req.user);
        const seen = new Set(recipients.map(r => String(r._id)));
        const existing = await PortalNotification.find({
          announcement: announcement._id,
          kind: 'announcement'
        }).session(session).lean();
        const now = new Date();
        const ops = [];
        for (const recipient of recipients) {
          const id = String(recipient._id);
          const existingNotice = existing.find(n => String(n.recipient) === id);
          if (existingNotice) {
            const update = { $set: { title: announcement.title } };
            if (existingNotice.clearedAt) update.$unset = { clearedAt: '' };
            ops.push({
              updateOne: {
                filter: { _id: existingNotice._id },
                update,
                session
              }
            });
          } else {
            ops.push({
              updateOne: {
                filter: {
                  recipient: recipient._id,
                  announcement: announcement._id,
                  kind: 'announcement'
                },
                update: {
                  $setOnInsert: {
                    recipient: recipient._id,
                    announcement: announcement._id,
                    kind: 'announcement',
                    title: announcement.title,
                    body: `Published ${announcement.createdAt.toLocaleString()}.`
                  }
                },
                upsert: true,
                session
              }
            });
          }
        }
        for (const notice of existing) {
          if (!seen.has(String(notice.recipient)) && !notice.clearedAt) {
            ops.push({
              updateOne: {
                filter: { _id: notice._id },
                update: { $set: { clearedAt: now } },
                session
              }
            });
          }
        }
        if (ops.length) {
          await PortalNotification.bulkWrite(ops, { session, ordered: true });
        }
      }
    });
    if (!announcement) return res.status(404).json({ success: false, message: 'Announcement not found.' });
    return res.json({ success: true, announcement });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.delete('/announcements/:id', requireAuth, requireRole('admin', 'warden'), announcementLimiter, async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid announcement identifier.' });
  let session;
  try {
    session = await Announcement.startSession();
    let announcement;
    let forbidden = false;
    await session.withTransaction(async () => {
      announcement = await Announcement.findById(req.params.id).session(session);
      if (!announcement) return;
      if (req.user.role === 'warden' && String(announcement.author) !== String(req.user._id)) {
        forbidden = true;
        return;
      }
      await Announcement.deleteOne({ _id: announcement._id }, { session });
      await PortalNotification.updateMany(
        { announcement: announcement._id, kind: 'announcement', readAt: { $exists: false } },
        { $set: { readAt: new Date() } },
        { session }
      );
    });
    if (!announcement) return res.status(404).json({ success: false, message: 'Announcement not found.' });
    if (forbidden) return res.status(403).json({ success: false, message: 'Wardens may delete only announcements they created.' });
    return res.json({ success: true });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

export default router;
