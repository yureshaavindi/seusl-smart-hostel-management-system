import mongoose from 'mongoose';

const passwordResetTokenSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  tokenHash: { type: String, required: true, unique: true, select: false },
  purpose: { type: String, enum: ['admin-key'], required: true, default: 'admin-key' },
  expiresAt: { type: Date, required: true },
  consumedAt: { type: Date }
}, { timestamps: true, versionKey: false });

passwordResetTokenSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.tokenHash;
    return ret;
  }
});
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
passwordResetTokenSchema.index({ user: 1, consumedAt: 1 });
// Null equality includes both legacy missing fields and explicit null values.
passwordResetTokenSchema.index(
  { user: 1, purpose: 1 },
  { unique: true, partialFilterExpression: { consumedAt: null } }
);

export default mongoose.models.PasswordResetToken || mongoose.model('PasswordResetToken', passwordResetTokenSchema);
