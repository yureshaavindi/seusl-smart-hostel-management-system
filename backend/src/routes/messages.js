import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import Allocation from '../models/Allocation.js';
import Announcement from '../models/Announcement.js';
import ContactMessage from '../models/ContactMessage.js';
import FeePayment from '../models/FeePayment.js';
import HostelRule from '../models/HostelRule.js';
import MaintenanceComplaint from '../models/MaintenanceComplaint.js';
import PortalNotification from '../models/PortalNotification.js';
import PasswordResetRequest from '../models/PasswordResetRequest.js';
import RegistrationNumberChangeRequest from '../models/RegistrationNumberChangeRequest.js';
import User from '../models/User.js';
import WardenMessage, { pendingWardenAssignment } from '../models/WardenMessage.js';
import WardenRoom from '../models/WardenRoom.js';
import { visibleAnnouncementQuery } from '../services/announcementVisibility.js';
import { newWardenMessageNotification } from '../services/wardenMessageDelivery.js';
import { isVisibleRegistrationNotification } from '../services/notificationVisibility.js';

const router = Router();
const messageWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many messages. Please try again later.' }
});
const messageInput = z.object({
  subject: z.string().trim().min(2).max(150),
  message: z.string().trim().min(1).max(5000)
}).strict();
const replyInput = z.object({ message: z.string().trim().min(1).max(5000) }).strict();
const profileInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).transform(value => value.toLowerCase()),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{9,20}$/),
  address: z.string().trim().min(3).max(500)
}).strict();
const notificationView = ({ _id, kind, title, body, message, announcement, complaint, payment, registration, contactMessage, rule, ruleVersion, passwordResetRequest, registrationNumberChangeRequest, readAt, createdAt }) => ({
  id: String(_id), kind, title, body,
  ...(message ? { messageId: String(message) } : {}),
  ...(announcement ? { announcementId: String(announcement) } : {}),
  ...(complaint ? { complaintId: String(complaint) } : {}),
  ...(payment ? { paymentId: String(payment) } : {}),
  ...(registration ? { registrationId: String(registration) } : {}),
  ...(contactMessage ? { contactMessageId: String(contactMessage) } : {}),
  ...(rule ? { ruleId: String(rule), ruleVersion } : {}),
  ...(passwordResetRequest ? { passwordResetRequestId: String(passwordResetRequest) } : {}),
  ...(registrationNumberChangeRequest ? { registrationNumberChangeRequestId: String(registrationNumberChangeRequest) } : {}),
  readAt, createdAt
});

router.post('/student/messages', requireAuth, requireRole('student'), messageWriteLimiter, async (req, res, next) => {
  const parsed = messageInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  let session;
  try {
    session = await WardenMessage.startSession();
    const result = await session.withTransaction(async () => {
      const allocation = await Allocation.findOne({
        student: req.user._id, hostelType: req.user.hostelType, status: 'Active'
      }).select('hostelType villa').session(session).lean();
      if (!allocation) return { status: 409, message: 'A confirmed hostel allocation is required to message your warden.' };

      const warden = await User.findOne({
        role: 'warden', status: 'Approved', isActive: true, isRemoved: { $ne: true },
        hostelType: allocation.hostelType, assignedVilla: allocation.villa
      }).select('_id').session(session).lean();
      if (!warden) {
        // Both operations write the villa's warden room, so a concurrent appointment
        // retries with either the new warden or the newly queued message visible.
        const room = await WardenRoom.updateOne(
          { hostelType: allocation.hostelType, villa: allocation.villa, active: true },
          { $inc: { messageRoutingVersion: 1 } },
          { session, timestamps: false }
        );
        if (!room.matchedCount) return { status: 503, message: 'Messaging is temporarily unavailable for this villa.' };
      }

      const [conversation] = await WardenMessage.create([{
        student: req.user._id,
        warden: warden?._id ?? null,
        hostelType: allocation.hostelType,
        villa: allocation.villa,
        status: warden ? 'New' : pendingWardenAssignment,
        subject: parsed.data.subject,
        messages: [{ sender: req.user._id, senderRole: 'student', text: parsed.data.message }]
      }], { session });
      if (warden) {
        await PortalNotification.create([newWardenMessageNotification(conversation, warden._id)], { session, ordered: true });
      }
      return { conversation };
    });
    if (!result.conversation) return res.status(result.status).json({ success: false, message: result.message });
    return res.status(201).json({ success: true, conversation: result.conversation.toObject() });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.get('/student/messages', requireAuth, requireRole('student'), async (req, res, next) => {
  try {
    const [conversations, allocation] = await Promise.all([
      WardenMessage.find({ student: req.user._id, studentDeletedAt: { $exists: false } })
      .populate('warden', 'fullName')
      .populate('messages.sender', 'fullName')
      .sort({ lastMessageAt: -1 }).lean(),
      Allocation.findOne({
        student: req.user._id, hostelType: req.user.hostelType, status: 'Active'
      }).select('hostelType villa building floor roomNumber roomId').lean()
    ]);
    let assignment = null;
    if (allocation) {
      const [warden, wardenRoom] = await Promise.all([User.findOne({
        role: 'warden',
        status: 'Approved',
        isActive: true,
        isRemoved: { $ne: true },
        hostelType: allocation.hostelType,
        assignedVilla: allocation.villa
      }).select('fullName phone publicPhoneApproved').lean(), WardenRoom.findOne({
        hostelType: allocation.hostelType,
        villa: allocation.villa,
        active: true
      }).select('roomNumber warden').lean()]);
      assignment = {
        hostelType: allocation.hostelType,
        villa: allocation.villa,
        building: allocation.building,
        floor: allocation.floor,
        roomNumber: allocation.roomNumber,
        roomId: allocation.roomId,
        wardenRoomNumber: wardenRoom?.warden && String(wardenRoom.warden) === String(warden?._id) ? wardenRoom.roomNumber : null,
        warden: warden ? {
          fullName: warden.fullName,
          phone: warden.publicPhoneApproved ? warden.phone : null,
          roomNumber: wardenRoom?.warden && String(wardenRoom.warden) === String(warden._id) ? wardenRoom.roomNumber : null
        } : null
      };
    }
    return res.json({ success: true, conversations, assignment });
  } catch (error) { return next(error); }
});

router.get('/warden/messages', requireAuth, requireRole('warden'), async (req, res, next) => {
  if (!req.user.hostelType || !req.user.assignedVilla) {
    return res.status(409).json({ success: false, message: 'This warden account needs an assigned hostel and villa.' });
  }
  try {
    const conversations = await WardenMessage.find({
      warden: req.user._id, hostelType: req.user.hostelType, villa: req.user.assignedVilla,
      wardenDeletedAt: { $exists: false }
    }).populate('student', 'fullName registrationNumber phone')
      .populate('messages.sender', 'fullName')
      .sort({ lastMessageAt: -1 }).lean();
    const allocations = await Allocation.find({
      student: { $in: conversations.map(conversation => conversation.student?._id).filter(Boolean) },
      hostelType: req.user.hostelType,
      villa: req.user.assignedVilla,
      status: 'Active'
    }).select('student building floor roomNumber roomId').lean();
    const allocationByStudent = new Map(allocations.map(allocation => [String(allocation.student), allocation]));
    const visibleConversations = conversations.map(conversation => {
      const allocation = allocationByStudent.get(String(conversation.student?._id));
      return {
        ...conversation,
        student: conversation.student ? {
          fullName: conversation.student.fullName,
          registrationNumber: conversation.student.registrationNumber,
          phone: allocation ? conversation.student.phone : null,
          building: allocation?.building || '',
          floor: allocation?.floor ?? null,
          roomNumber: allocation?.roomNumber || '',
          roomId: allocation?.roomId || ''
        } : null
      };
    });
    return res.json({ success: true, conversations: visibleConversations });
  } catch (error) { return next(error); }
});

router.patch('/student/messages/:id/read', requireAuth, requireRole('student'), async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid message identifier.' });
  let session;
  try {
    session = await WardenMessage.startSession();
    let conversation;
    await session.withTransaction(async () => {
      conversation = await WardenMessage.findOneAndUpdate({
        _id: req.params.id,
        student: req.user._id,
        studentDeletedAt: { $exists: false },
        messages: { $elemMatch: { senderRole: 'warden' } }
      }, { $set: { studentReadAt: new Date() } }, { new: true, session });
      if (conversation) {
        await PortalNotification.updateMany({
          recipient: req.user._id,
          message: conversation._id,
          kind: 'warden-message-reply',
          readAt: { $exists: false }
        }, { $set: { readAt: new Date() } }, { session });
      }
    });
    if (!conversation) return res.status(404).json({ success: false, message: 'Message not found in your conversations.' });
    return res.json({ success: true, conversation });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.patch('/warden/messages/:id/read', requireAuth, requireRole('warden'), async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid message identifier.' });
  if (!req.user.hostelType || !req.user.assignedVilla) {
    return res.status(409).json({ success: false, message: 'This warden account needs an assigned hostel and villa.' });
  }
  let session;
  try {
    session = await WardenMessage.startSession();
    let conversation;
    await session.withTransaction(async () => {
      conversation = await WardenMessage.findOneAndUpdate({
        _id: req.params.id,
        warden: req.user._id,
        hostelType: req.user.hostelType,
        villa: req.user.assignedVilla,
        wardenDeletedAt: { $exists: false },
        status: 'New'
      }, {
        $set: { wardenReadAt: new Date(), status: 'Read' }
      }, { new: true, session });
      if (conversation) {
        await PortalNotification.updateMany({
          recipient: req.user._id,
          message: conversation._id,
          kind: 'student-warden-message',
          readAt: { $exists: false }
        }, { $set: { readAt: new Date() } }, { session });
      } else {
        conversation = await WardenMessage.findOne({
          _id: req.params.id,
          warden: req.user._id,
          hostelType: req.user.hostelType,
          villa: req.user.assignedVilla,
          wardenDeletedAt: { $exists: false }
        }).session(session);
      }
    });
    if (!conversation) return res.status(404).json({ success: false, message: 'Message not found in your assigned villa.' });
    return res.json({ success: true, conversation });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.post('/warden/messages/:id/replies', requireAuth, requireRole('warden'), messageWriteLimiter, async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid message identifier.' });
  const parsed = replyInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  if (!req.user.hostelType || !req.user.assignedVilla) {
    return res.status(409).json({ success: false, message: 'This warden account needs an assigned hostel and villa.' });
  }
  let session;
  try {
    session = await WardenMessage.startSession();
    let conversation;
    await session.withTransaction(async () => {
      conversation = await WardenMessage.findOneAndUpdate({
        _id: req.params.id, warden: req.user._id,
        hostelType: req.user.hostelType, villa: req.user.assignedVilla,
        wardenDeletedAt: { $exists: false }
      }, {
        $push: { messages: { sender: req.user._id, senderRole: 'warden', text: parsed.data.message } },
        $set: { lastMessageAt: new Date(), studentReadAt: null, wardenReadAt: new Date(), status: 'Replied' }
      }, { new: true, runValidators: true, session });
      if (!conversation) return;
      await PortalNotification.updateMany({
        recipient: req.user._id,
        message: conversation._id,
        kind: 'student-warden-message',
        readAt: { $exists: false }
      }, { $set: { readAt: new Date() } }, { session });
      await PortalNotification.create([{
        recipient: conversation.student,
        kind: 'warden-message-reply',
        title: 'Reply from your warden',
        body: `Your warden replied to “${conversation.subject}”.`,
        message: conversation._id
      }], { session, ordered: true });
    });
    if (!conversation) return res.status(404).json({ success: false, message: 'Message not found in your assigned villa.' });
    return res.json({ success: true, conversation });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.get('/notifications', requireAuth, async (req, res, next) => {
  req.apiOperation = 'notifications-list';
  try {
    req.apiStage = 'load recipient notifications and unread count';
    const [notifications, unreadCount] = await Promise.all([
      PortalNotification.find({ recipient: req.user._id, clearedAt: { $exists: false } }).sort({ createdAt: -1 }).limit(50).lean(),
      PortalNotification.countDocuments({ recipient: req.user._id, clearedAt: { $exists: false }, readAt: { $exists: false } })
    ]);
    req.apiStage = 'resolve accessible notification targets';
    req.apiStage = 'resolve message notification targets';
    const messageIds = notifications.filter(item => item.message).map(item => item.message);
    const messageScope = req.user.role === 'student'
      ? { student: req.user._id, studentDeletedAt: { $exists: false } }
      : req.user.role === 'warden'
        ? { warden: req.user._id, hostelType: req.user.hostelType, villa: req.user.assignedVilla, wardenDeletedAt: { $exists: false } }
        : null;
    const accessibleMessages = messageScope && messageIds.length
      ? await WardenMessage.find({ _id: { $in: messageIds }, ...messageScope }).select('_id').lean()
      : [];
    const accessibleMessageIds = new Set(accessibleMessages.map(item => String(item._id)));
    req.apiStage = 'resolve announcement notification targets';
    const announcementIds = notifications.filter(item => item.announcement).map(item => item.announcement);
    const announcementAllocation = req.user.role === 'student'
      ? await Allocation.findOne({ student: req.user._id, status: 'Active' }).select('hostelType villa').lean()
      : null;
    const accessibleAnnouncements = announcementIds.length
      ? await Announcement.find({
        _id: { $in: announcementIds },
        ...visibleAnnouncementQuery(req.user, announcementAllocation)
      }).select('_id').lean()
      : [];
    const accessibleAnnouncementIds = new Set(accessibleAnnouncements.map(item => String(item._id)));
    req.apiStage = 'resolve complaint notification targets';
    const complaintIds = notifications.filter(item => item.complaint).map(item => item.complaint);
    const complaintScope = req.user.role === 'student'
      ? { student: req.user._id }
      : req.user.role === 'warden'
        ? { hostelType: req.user.hostelType, villa: req.user.assignedVilla }
        : {};
    const accessibleComplaints = complaintIds.length
      ? await MaintenanceComplaint.find({ _id: { $in: complaintIds }, ...complaintScope }).select('_id').lean()
      : [];
    const accessibleComplaintIds = new Set(accessibleComplaints.map(item => String(item._id)));
    req.apiStage = 'resolve payment notification targets';
    const paymentIds = notifications.filter(item => item.payment).map(item => item.payment);
    const paymentScope = req.user.role === 'student'
      ? { student: req.user._id }
      : req.user.role === 'warden'
        ? { receivedBy: req.user._id }
        : {};
    const accessiblePayments = paymentIds.length
      ? await FeePayment.find({ _id: { $in: paymentIds }, ...paymentScope }).select('_id').lean()
      : [];
    const accessiblePaymentIds = new Set(accessiblePayments.map(item => String(item._id)));
    req.apiStage = 'resolve registration notification targets';
    const registrationIds = notifications.filter(item => item.registration).map(item => item.registration);
    const registrationQuery = req.user.role === 'admin'
      ? { _id: { $in: registrationIds }, role: { $in: ['student', 'warden'] } }
      : req.user.role === 'warden'
        ? {
          _id: { $in: registrationIds }, role: 'student', hostelType: req.user.hostelType,
          'studentRegistration.preferredVilla': req.user.assignedVilla
        }
        : { _id: { $in: [] } };
    const accessibleRegistrations = registrationIds.length
      ? await User.find(registrationQuery).select('_id status').lean()
      : [];
    const accessibleRegistrationIds = new Set(accessibleRegistrations.map(item => String(item._id)));
    const registrationStatusById = new Map(accessibleRegistrations.map(item => [String(item._id), item.status]));
    req.apiStage = 'resolve contact-message notification targets';
    const contactMessageIds = notifications.filter(item => item.contactMessage).map(item => item.contactMessage);
    const accessibleContactMessages = req.user.role === 'admin' && contactMessageIds.length
      ? await ContactMessage.find({ _id: { $in: contactMessageIds } }).select('_id').lean()
      : [];
    const accessibleContactMessageIds = new Set(accessibleContactMessages.map(item => String(item._id)));
    req.apiStage = 'resolve hostel-rule notification targets';
    const ruleIds = notifications.filter(item => item.rule).map(item => item.rule);
    let ruleScope = { _id: { $in: ruleIds }, published: true };
    if (req.user.role === 'warden') {
      ruleScope = {
        _id: { $in: ruleIds },
        $or: [
          { published: true, $and: [{ $or: [{ hostelType: null }, { hostelType: req.user.hostelType }] }, { $or: [{ villa: null }, { villa: req.user.assignedVilla }] }] },
          { createdBy: req.user._id, hostelType: req.user.hostelType, villa: req.user.assignedVilla }
        ]
      };
    } else if (req.user.role === 'admin') {
      ruleScope = { _id: { $in: ruleIds } };
    } else {
      const allocation = await Allocation.findOne({ student: req.user._id, status: 'Active' }).select('hostelType villa').lean();
      ruleScope = allocation ? {
        _id: { $in: ruleIds }, published: true,
        $and: [{ $or: [{ hostelType: null }, { hostelType: allocation.hostelType }] }, { $or: [{ villa: null }, { villa: allocation.villa }] }]
      } : { _id: { $in: [] } };
    }
    const accessibleRules = ruleIds.length ? await HostelRule.find(ruleScope).select('_id').lean() : [];
    const accessibleRuleIds = new Set(accessibleRules.map(item => String(item._id)));
    req.apiStage = 'resolve password-reset notification targets';
    const resetRequestIds = notifications.filter(item => item.passwordResetRequest).map(item => item.passwordResetRequest);
    const accessibleResetRequests = req.user.role === 'admin' && resetRequestIds.length
      ? await PasswordResetRequest.find({ _id: { $in: resetRequestIds } }).select('_id').lean()
      : [];
    const accessibleResetRequestIds = new Set(accessibleResetRequests.map(item => String(item._id)));
    const numberRequestIds = notifications.filter(item => item.registrationNumberChangeRequest).map(item => item.registrationNumberChangeRequest);
    const accessibleNumberRequests = numberRequestIds.length ? await RegistrationNumberChangeRequest.find({ _id: { $in: numberRequestIds }, ...(req.user.role === 'admin' ? {} : { user: req.user._id }) }).select('_id').lean() : [];
    const accessibleNumberRequestIds = new Set(accessibleNumberRequests.map(item => String(item._id)));
    const visibleNotifications = notifications.filter(item => isVisibleRegistrationNotification(item, registrationStatusById));
    const hiddenUnreadCount = notifications.reduce((count, item) => (
      item.registration && !visibleNotifications.includes(item) && !item.readAt ? count + 1 : count
    ), 0);
    return res.json({
      success: true,
      notifications: visibleNotifications.map(item => notificationView({
        ...item,
        message: item.message && accessibleMessageIds.has(String(item.message)) ? item.message : null,
        announcement: item.announcement && accessibleAnnouncementIds.has(String(item.announcement)) ? item.announcement : null,
        complaint: item.complaint && accessibleComplaintIds.has(String(item.complaint)) ? item.complaint : null,
        payment: item.payment && accessiblePaymentIds.has(String(item.payment)) ? item.payment : null,
        registration: item.registration && accessibleRegistrationIds.has(String(item.registration)) ? item.registration : null,
        contactMessage: item.contactMessage && accessibleContactMessageIds.has(String(item.contactMessage)) ? item.contactMessage : null,
        rule: item.rule && accessibleRuleIds.has(String(item.rule)) ? item.rule : null,
        registrationNumberChangeRequest: item.registrationNumberChangeRequest && accessibleNumberRequestIds.has(String(item.registrationNumberChangeRequest)) ? item.registrationNumberChangeRequest : null,
        passwordResetRequest: item.passwordResetRequest && accessibleResetRequestIds.has(String(item.passwordResetRequest)) ? item.passwordResetRequest : null
      })),
      unreadCount: Math.max(0, unreadCount - hiddenUnreadCount)
    });
  } catch (error) { return next(error); }
});

router.get('/warden/profile', requireAuth, requireRole('warden'), async (req, res, next) => {
  try {
    const room = await WardenRoom.findOne({
      warden: req.user._id, active: true,
      hostelType: req.user.hostelType, villa: req.user.assignedVilla
    }).select('roomNumber').lean();
    return res.json({
      success: true,
      profile: {
        id: String(req.user._id),
        fullName: req.user.fullName,
        registrationNumber: req.user.registrationNumber,
        gender: req.user.gender,
        hostelType: req.user.hostelType,
        assignedVilla: req.user.assignedVilla || null,
        roomNumber: room?.roomNumber || null,
        phone: req.user.phone,
        email: req.user.email,
        address: req.user.address,
        status: req.user.status
      }
    });
  } catch (error) { return next(error); }
});

router.patch('/warden/profile', requireAuth, requireRole('warden'), async (req, res, next) => {
  const parsed = profileInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  try {
    const user = await User.findOneAndUpdate(
      { _id: req.user._id, role: 'warden', status: 'Approved', isActive: true, isRemoved: { $ne: true } },
      { $set: parsed.data },
      { new: true, runValidators: true }
    ).select('fullName registrationNumber gender hostelType assignedVilla phone email address status');
    if (!user) return res.status(404).json({ success: false, message: 'Warden profile not found.' });
    const room = await WardenRoom.findOne({ warden: user._id, active: true }).select('roomNumber').lean();
    return res.json({ success: true, profile: { ...user.toObject(), roomNumber: room?.roomNumber || null } });
  } catch (error) {
    if (error?.code === 11000 && error?.keyPattern?.email) {
      return res.status(409).json({ success: false, message: 'That email address is already associated with another account.' });
    }
    return next(error);
  }
});

router.delete('/student/messages/:id', requireAuth, requireRole('student'), async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid message identifier.' });
  let session;
  try {
    session = await WardenMessage.startSession();
    let conversation;
    await session.withTransaction(async () => {
      conversation = await WardenMessage.findOneAndUpdate({
        _id: req.params.id, student: req.user._id, studentDeletedAt: { $exists: false }
      }, { $set: { studentDeletedAt: new Date() } }, { new: true, session });
      if (conversation) await PortalNotification.updateMany({
        recipient: req.user._id, message: conversation._id, readAt: { $exists: false }
      }, { $set: { readAt: new Date() } }, { session });
    });
    if (!conversation) return res.status(404).json({ success: false, message: 'Message not found in your conversations.' });
    return res.json({ success: true });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.delete('/warden/messages/:id', requireAuth, requireRole('warden'), async (req, res, next) => {
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid message identifier.' });
  if (!req.user.hostelType || !req.user.assignedVilla) {
    return res.status(409).json({ success: false, message: 'This warden account needs an assigned hostel and villa.' });
  }
  let session;
  try {
    session = await WardenMessage.startSession();
    let conversation;
    await session.withTransaction(async () => {
      conversation = await WardenMessage.findOneAndUpdate({
        _id: req.params.id, warden: req.user._id,
        hostelType: req.user.hostelType, villa: req.user.assignedVilla,
        wardenDeletedAt: { $exists: false }
      }, { $set: { wardenDeletedAt: new Date() } }, { new: true, session });
      if (conversation) await PortalNotification.updateMany({
        recipient: req.user._id, message: conversation._id, readAt: { $exists: false }
      }, { $set: { readAt: new Date() } }, { session });
    });
    if (!conversation) return res.status(404).json({ success: false, message: 'Message not found in your assigned villa.' });
    return res.json({ success: true });
  } catch (error) { return next(error); }
  finally { await session?.endSession(); }
});

router.patch('/notifications/:id/read', requireAuth, async (req, res, next) => {
  req.apiOperation = 'notification-mark-read';
  if (!isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid notification identifier.' });
  try {
    req.apiStage = 'mark recipient notification read';
    let notification = await PortalNotification.findOneAndUpdate({
      _id: req.params.id,
      recipient: req.user._id,
      clearedAt: { $exists: false },
      readAt: { $exists: false }
    }, { $set: { readAt: new Date() } }, { new: true }).lean();
    if (!notification) {
      req.apiStage = 'confirm notification already read by recipient';
      notification = await PortalNotification.findOne({
        _id: req.params.id,
        recipient: req.user._id,
        clearedAt: { $exists: false }
      }).lean();
    }
    if (!notification) return res.status(404).json({ success: false, message: 'Notification not found.' });
    return res.json({ success: true, notification: notificationView(notification) });
  } catch (error) { return next(error); }
});

router.patch('/notifications/read-all', requireAuth, async (req, res, next) => {
  req.apiOperation = 'notifications-mark-all-read';
  try {
    req.apiStage = 'mark recipient notifications read';
    const result = await PortalNotification.updateMany({
      recipient: req.user._id, clearedAt: { $exists: false }, readAt: { $exists: false }
    }, { $set: { readAt: new Date() } });
    return res.json({ success: true, updatedCount: result.modifiedCount });
  } catch (error) { return next(error); }
});

router.delete('/notifications/clear', requireAuth, async (req, res, next) => {
  req.apiOperation = 'notifications-clear';
  try {
    const now = new Date();
    req.apiStage = 'clear recipient notifications';
    const result = await PortalNotification.updateMany({
      recipient: req.user._id, clearedAt: { $exists: false }
    }, { $set: { clearedAt: now, readAt: now } });
    return res.json({ success: true, clearedCount: result.modifiedCount });
  } catch (error) { return next(error); }
});

export default router;
