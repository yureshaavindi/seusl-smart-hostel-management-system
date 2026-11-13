import mongoose from 'mongoose';

const demoFeeTransactionSchema = new mongoose.Schema({
  transactionId: { type: String, required: true, unique: true, immutable: true },
  idempotencyKey: { type: String, required: true, immutable: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  obligation: { type: mongoose.Schema.Types.ObjectId, ref: 'AnnualFeeObligation', required: true, immutable: true },
  registrationNumber: { type: String, required: true, trim: true, uppercase: true, immutable: true },
  hostelType: { type: String, enum: ['male', 'female'], required: true, immutable: true },
  villa: { type: String, required: true, immutable: true },
  academicYear: { type: String, required: true, match: /^\d{4}\/\d{4}$/, immutable: true },
  paymentMethod: { type: String, enum: ['demo_card'], default: 'demo_card', required: true, immutable: true },
  amount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  status: { type: String, enum: ['Pending', 'Success', 'Failed', 'Cancelled'], default: 'Pending', required: true },
  isDemo: { type: Boolean, default: true, required: true, immutable: true },
  expiresAt: { type: Date, required: true, immutable: true },
  completedAt: Date,
  failureReason: { type: String, trim: true, maxlength: 240 }
}, { timestamps: true, versionKey: false });

demoFeeTransactionSchema.index({ student: 1, idempotencyKey: 1 }, { unique: true });
demoFeeTransactionSchema.index({ hostelType: 1, villa: 1, academicYear: 1, status: 1, createdAt: -1 });
demoFeeTransactionSchema.index({ student: 1, createdAt: -1 });

export default mongoose.models.DemoFeeTransaction || mongoose.model('DemoFeeTransaction', demoFeeTransactionSchema);
