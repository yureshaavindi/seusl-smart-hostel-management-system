import mongoose from 'mongoose';

const roomRequestSchema = new mongoose.Schema({
  hostelType: { type: String, enum: ['male', 'female'] },
  preferredVilla: { type: String, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'] },
  preferredRoom: { type: String, trim: true, maxlength: 40 }
}, { _id: false });

const userSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  registrationNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  phone: { type: String, required: true, trim: true, maxlength: 30 },
  address: { type: String, required: true, trim: true, maxlength: 500 },
  gender: { type: String, enum: ['Female', 'Male', 'Other'], required: function requiredForNonAdmin() { return this.role !== 'admin'; } },
  role: { type: String, enum: ['student', 'warden', 'admin'], required: true, immutable: true },
  // Admin is central and intentionally has no hostelType. Legacy accounts remain unassigned.
  hostelType: { type: String, enum: ['male', 'female'] },
  status: { type: String, enum: ['Pending Approval', 'Approved', 'Rejected', 'Suspended'], required: true, default: 'Pending Approval' },
  isActive: { type: Boolean, default: false },
  isRemoved: { type: Boolean, default: false },
  removedAt: { type: Date },
  removedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  passwordHash: { type: String, required: true, select: false },
  tokenVersion: { type: Number, default: 0, min: 0, select: false },
  registrationNumberChangeRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'RegistrationNumberChangeRequest', select: false },
  adminRecoveryKeyHash: { type: String, select: false },
  recoveryPinHash: { type: String, select: false, immutable: true },
  recoveryFailedAttempts: { type: Number, select: false, immutable: true },
  recoveryLockedUntil: { type: Date, select: false, immutable: true },
  studentRegistration: { type: roomRequestSchema, required: false },
  allocationReviewStatus: { type: String, enum: ['Pending', 'Review Required', 'Allocated', 'Not Required'], default: 'Not Required' },
  allocationReviewReason: { type: String, trim: true, maxlength: 500 },
  assignedVilla: { type: String, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'] },
  publicPhoneApproved: { type: Boolean, default: false },
  // A sparse unique value reserves at most one pending/approved primary warden per villa.
  wardenVillaKey: { type: String, select: false },
  reviewedAt: { type: Date },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  rejectionReason: { type: String, trim: true, maxlength: 500 },
  lastLoginAt: { type: Date }
}, { timestamps: true, versionKey: false });

userSchema.index({ registrationNumber: 1 }, { unique: true });
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ wardenVillaKey: 1 }, { unique: true, sparse: true });
userSchema.index({ role: 1, status: 1, fullName: 1 });
userSchema.index({ role: 1, isRemoved: 1, hostelType: 1, status: 1 });

userSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.passwordHash;
    delete ret.tokenVersion;
    delete ret.registrationNumberChangeRequest;
    delete ret.adminRecoveryKeyHash;
    delete ret.recoveryPinHash;
    delete ret.recoveryFailedAttempts;
    delete ret.recoveryLockedUntil;
    delete ret.wardenVillaKey;
    return ret;
  }
});

export default mongoose.models.User || mongoose.model('User', userSchema);
