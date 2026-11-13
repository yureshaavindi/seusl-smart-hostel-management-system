import mongoose from 'mongoose';

const passwordResetRequestSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['student', 'warden'], required: true },
  pendingPasswordHash: { type: String, required: true, select: false },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending', required: true },
  requestedAt: { type: Date, default: Date.now, required: true },
  reviewedAt: { type: Date },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewNote: { type: String, trim: true, maxlength: 500 }
}, { timestamps: true, versionKey: false });

passwordResetRequestSchema.index(
  { user: 1 },
  { unique: true, partialFilterExpression: { status: 'Pending' } }
);
passwordResetRequestSchema.index({ status: 1, requestedAt: -1 });

passwordResetRequestSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.pendingPasswordHash;
    return ret;
  }
});

export default mongoose.models.PasswordResetRequest || mongoose.model('PasswordResetRequest', passwordResetRequestSchema);
