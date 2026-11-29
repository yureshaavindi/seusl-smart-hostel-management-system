import { Router } from 'express';
import mongoose from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/auth.js';
import MaintenanceComplaint from '../models/MaintenanceComplaint.js';
import { runComplaintAnalysis } from '../services/complaintAnalysis.js';
import { complaintReviewSchema, hostelAiConfigured } from '../services/hostelAi.js';

const router = Router();
const retryLimiter = rateLimit({
  windowMs: 60_000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Too many analysis requests. Please try again shortly.' }
});

function complaintScope(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid complaint identifier.' });
  }
  const user = req.user;
  const scope = { _id: req.params.id };
  if (user.role === 'student') scope.student = user._id;
  if (user.role === 'warden') {
    if (!['male', 'female'].includes(user.hostelType) || !/^Villa [1-5]$/.test(user.assignedVilla || '')) {
      return res.status(403).json({ success: false, message: 'A valid hostel and villa assignment is required.' });
    }
    Object.assign(scope, { hostelType: user.hostelType, villa: user.assignedVilla });
  }
  req.complaintScope = scope;
  return next();
}

function notFound(res) {
  return res.status(404).json({ success: false, message: 'Complaint or attachment not found.' });
}

router.get('/complaints/:id/photo', requireAuth, requireRole('student', 'warden', 'admin'), complaintScope, async (req, res) => {
  const complaint = await MaintenanceComplaint.findOne({ ...req.complaintScope, hasPhoto: true }).select('+photo');
  if (!complaint?.photo) return notFound(res);
  return res.set('Cache-Control', 'private, no-store')
    .set('Content-Disposition', 'inline; filename="maintenance-photo.jpg"')
    .type('jpeg')
    .send(Buffer.from(complaint.photo));
});

router.post('/complaints/:id/analysis', requireAuth, requireRole('warden', 'admin'), retryLimiter, complaintScope, async (req, res) => {
  const scope = req.complaintScope;
  const complaint = await MaintenanceComplaint.findOne(scope).select('aiOptIn aiAnalysis');
  if (!complaint) return notFound(res);
  if (!complaint.aiOptIn) return res.status(409).json({ success: false, message: 'AI review was not requested for this complaint.' });
  if (complaint.aiAnalysis) return res.json({ success: true, analysis: complaint.aiAnalysis });
  if (!hostelAiConfigured()) return res.status(503).json({ success: false, code: 'AI_NOT_CONFIGURED', message: 'AI analysis has not been configured.' });
  const analysis = await runComplaintAnalysis(scope);
  if (!analysis) {
    return res.status(503).json({ success: false, message: 'AI analysis is pending or temporarily unavailable. Please try again shortly.' });
  }
  return res.json({ success: true, analysis });
});

router.patch('/complaints/:id/analysis', requireAuth, requireRole('warden', 'admin'), complaintScope, async (req, res) => {
  const parsed = complaintReviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: 'Provide a valid category, urgency, and summary.' });
  const complaint = await MaintenanceComplaint.findOneAndUpdate({
    ...req.complaintScope, aiAnalysis: { $ne: null }
  }, { $set: {
    aiReview: { ...parsed.data, reviewedBy: req.user._id, reviewedAt: new Date() }
  } }, { returnDocument: 'after', runValidators: true, timestamps: false }).select('aiReview');
  if (!complaint) return notFound(res);
  return res.json({ success: true, review: complaint.aiReview });
});

export default router;
