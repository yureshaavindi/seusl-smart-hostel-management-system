import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import User from '../models/User.js';
import PortalNotification from '../models/PortalNotification.js';
import ContactMessage from '../models/ContactMessage.js';
import { getDatabaseState } from '../config/database.js';

const router = Router();

const submissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many contact submissions. Please try again later.' }
});

const submissionSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name.').max(100),
  email: z.string().trim().email('Enter a valid email address.').max(254),
  subject: z.string().trim().min(2, 'Enter a subject.').max(150),
  message: z.string().trim().min(5, 'Message must be at least 5 characters.').max(3000)
});

router.post('/', submissionLimiter, async (req, res, next) => {
  const parsed = submissionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
  }
  if (getDatabaseState() !== 'connected') {
    return res.status(503).json({
      success: false,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Contact messages are temporarily unavailable. Please try again later.'
    });
  }
  let session;
  try {
    session = await ContactMessage.startSession();
    let contactMessage;
    await session.withTransaction(async () => {
      [contactMessage] = await ContactMessage.create([parsed.data], { session });
      const administrators = await User.find({
        role: 'admin', status: 'Approved', isActive: true, isRemoved: { $ne: true }
      }).select('_id').session(session).lean();
      if (administrators.length) await PortalNotification.create(administrators.map(admin => ({
        recipient: admin._id,
        kind: 'contact-message',
        title: 'New contact message',
        body: contactMessage.subject,
        contactMessage: contactMessage._id
      })), { session, ordered: true });
    });
    return res.status(201).json({
      success: true,
      message: 'Your message was submitted to the hostel system. It has not been emailed to the university.',
      contactMessage: { id: contactMessage.id, createdAt: contactMessage.createdAt }
    });
  } catch (error) {
    return next(error);
  } finally { await session?.endSession(); }
});

export default router;
