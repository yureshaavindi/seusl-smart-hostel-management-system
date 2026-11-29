import mongoose from 'mongoose';
import { complaintCategories, complaintUrgencies } from '../services/hostelAi.js';

const recommendation = {
  category: { type: String, enum: complaintCategories, required: true },
  urgency: { type: String, enum: complaintUrgencies, required: true },
  summary: { type: String, required: true, maxlength: 450 }
};

const analysisSchema = new mongoose.Schema({
  ...recommendation,
  damage: { type: String, maxlength: 550 },
  generatedAt: { type: Date, required: true }
}, { _id: false });

const reviewSchema = new mongoose.Schema({
  ...recommendation,
  reviewedAt: { type: Date, required: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { _id: false });

const maintenanceComplaintSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  hostelType: { type: String, enum: ['male', 'female'], required: true },
  villa: { type: String, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'], required: true },
  roomId: { type: String, required: true, trim: true },
  building: { type: String, trim: true, default: '' },
  floor: { type: Number },
  roomNumber: { type: String, trim: true, default: '' },
  category: { type: String, enum: complaintCategories, required: true },
  subject: { type: String, trim: true, required: true, minlength: 3, maxlength: 150 },
  description: { type: String, trim: true, required: true, minlength: 5, maxlength: 1500 },
  submissionIdempotencyKey: { type: String, trim: true, immutable: true, select: false },
  hasPhoto: { type: Boolean, default: false },
  photo: { type: Buffer, select: false },
  photoHash: { type: String, select: false },
  aiOptIn: { type: Boolean, default: false },
  aiAnalysis: analysisSchema,
  aiReview: reviewSchema,
  aiAnalysisStartedAt: { type: Date, select: false },
  status: { type: String, enum: ['Pending', 'In Progress', 'Resolved', 'Open', 'Closed'], default: 'Pending', required: true },
  actionNote: { type: String, trim: true, maxlength: 1000, default: '' },
  resolutionNote: { type: String, trim: true, maxlength: 1000, default: '' },
  assignedWarden: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  actionHistory: [{
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    actorRole: { type: String, enum: ['warden', 'admin'], required: true },
    status: { type: String, enum: ['Pending', 'In Progress', 'Resolved'], required: true },
    actionNote: { type: String, trim: true, maxlength: 1000, default: '' },
    resolutionNote: { type: String, trim: true, maxlength: 1000, default: '' },
    createdAt: { type: Date, default: Date.now, required: true }
  }],
  resolvedAt: Date,
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true, versionKey: false });

maintenanceComplaintSchema.index({ hostelType: 1, villa: 1, status: 1, createdAt: -1 });
maintenanceComplaintSchema.index({ student: 1, createdAt: -1 });
maintenanceComplaintSchema.index(
  { submissionIdempotencyKey: 1 },
  { unique: true, partialFilterExpression: { submissionIdempotencyKey: { $type: 'string' } } }
);

export default mongoose.models.MaintenanceComplaint || mongoose.model('MaintenanceComplaint', maintenanceComplaintSchema);
