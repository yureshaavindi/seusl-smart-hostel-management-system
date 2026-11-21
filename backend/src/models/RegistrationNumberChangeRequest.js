import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  role: { type: String, enum: ['student', 'warden'], required: true, immutable: true },
  currentRegistrationNumber: { type: String, required: true, maxlength: 80, immutable: true },
  requestedRegistrationNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 80, immutable: true },
  reason: { type: String, required: true, trim: true, maxlength: 500, immutable: true },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending', required: true },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date
}, { timestamps: true, versionKey: false, autoIndex: false, autoCreate: false });

schema.index({ user: 1 }, { unique: true, partialFilterExpression: { status: 'Pending' } });
schema.index({ status: 1, createdAt: -1 });
export default mongoose.models.RegistrationNumberChangeRequest || mongoose.model('RegistrationNumberChangeRequest', schema);
