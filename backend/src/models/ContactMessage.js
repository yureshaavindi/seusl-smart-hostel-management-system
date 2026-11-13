import mongoose from 'mongoose';

const contactMessageSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  subject: { type: String, required: true, trim: true, minlength: 2, maxlength: 150 },
  message: { type: String, required: true, trim: true, minlength: 5, maxlength: 3000 },
  status: { type: String, enum: ['New', 'Read', 'Resolved'], default: 'New', required: true },
  readAt: Date,
  resolvedAt: Date
}, { timestamps: true, versionKey: false });

contactMessageSchema.index({ status: 1, createdAt: -1 });
contactMessageSchema.index({ createdAt: -1 });

export default mongoose.models.ContactMessage || mongoose.model('ContactMessage', contactMessageSchema);
