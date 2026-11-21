import mongoose from 'mongoose';

const portalNotificationSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['student-warden-message', 'warden-message-reply', 'announcement', 'student-complaint', 'warden-complaint', 'complaint-update', 'payment', 'student-registration', 'warden-registration', 'warden-application', 'contact-message', 'hostel-rule', 'password-reset-request', 'registration-number-change'], required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  body: { type: String, required: true, trim: true, maxlength: 300 },
  message: {
    type: mongoose.Schema.Types.ObjectId, ref: 'WardenMessage',
    required() { return ['student-warden-message', 'warden-message-reply'].includes(this.kind); }
  },
  announcement: {
    type: mongoose.Schema.Types.ObjectId, ref: 'Announcement',
    required() { return this.kind === 'announcement'; }
  },
  complaint: {
    type: mongoose.Schema.Types.ObjectId, ref: 'MaintenanceComplaint',
    required() { return ['student-complaint', 'warden-complaint', 'complaint-update'].includes(this.kind); }
  },
  payment: {
    type: mongoose.Schema.Types.ObjectId, ref: 'FeePayment',
    required() { return this.kind === 'payment'; }
  },
  registration: {
    type: mongoose.Schema.Types.ObjectId, ref: 'User',
    required() { return ['student-registration', 'warden-registration', 'warden-application'].includes(this.kind); }
  },
  contactMessage: {
    type: mongoose.Schema.Types.ObjectId, ref: 'ContactMessage',
    required() { return this.kind === 'contact-message'; }
  },
  rule: {
    type: mongoose.Schema.Types.ObjectId, ref: 'HostelRule',
    required() { return this.kind === 'hostel-rule'; }
  },
  ruleVersion: { type: Number },
  passwordResetRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'PasswordResetRequest', required() { return this.kind === 'password-reset-request'; } },
  readAt: { type: Date },
  registrationNumberChangeRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'RegistrationNumberChangeRequest', required() { return this.kind === 'registration-number-change'; } },
  clearedAt: { type: Date }
}, { timestamps: true, versionKey: false });

portalNotificationSchema.index({ recipient: 1, readAt: 1, createdAt: -1 });
portalNotificationSchema.index(
  { recipient: 1, announcement: 1, kind: 1 },
  { unique: true, partialFilterExpression: { kind: 'announcement', announcement: { $type: 'objectId' } } }
);
portalNotificationSchema.index({ recipient: 1, clearedAt: 1, readAt: 1 });
portalNotificationSchema.index(
  { recipient: 1, rule: 1, ruleVersion: 1 },
  { unique: true, partialFilterExpression: { kind: 'hostel-rule', rule: { $type: 'objectId' } } }
);
export default mongoose.models.PortalNotification || mongoose.model('PortalNotification', portalNotificationSchema);
