import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  target: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  action: { type: String, enum: ['registration-approved', 'registration-rejected', 'registration-reconsidered', 'student-removed', 'allocation-reconciled', 'reconciliation-preference-set', 'cash-payment-recorded', 'password-reset-requested', 'password-reset-request-approved', 'password-reset-request-rejected', 'registration-number-change-requested', 'registration-number-change-approved', 'registration-number-change-rejected', 'admin-registration-number-changed'], required: true },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
}, { timestamps: true, versionKey: false });

auditLogSchema.index({ target: 1, createdAt: -1 });
export default mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);
