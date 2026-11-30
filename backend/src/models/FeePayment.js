import mongoose from 'mongoose';

const feePaymentSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  obligation: { type: mongoose.Schema.Types.ObjectId, ref: 'AnnualFeeObligation', required: true },
  amount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  paymentMethod: { type: String, enum: ['Student Submission', 'Cash', 'Demo Card'], default: 'Student Submission', required: true },
  receiptImage: { type: Buffer, select: false },
  hasReceiptImage: { type: Boolean, default: false },
  receiptReference: { type: String, trim: true, maxlength: 160, default: '' },
  receiptNumber: {
    type: String, trim: true, uppercase: true, maxlength: 160,
    required: function receiptNumberRequiredForCash() { return this.paymentMethod === 'Cash'; }
  },
  cashIdempotencyKey: { type: String, trim: true, immutable: true },
  notes: { type: String, trim: true, maxlength: 500, default: '' },
  paymentDate: {
    type: Date,
    required: function paymentDateRequiredForCash() { return this.paymentMethod === 'Cash'; }
  },
  receivedBy: {
    type: mongoose.Schema.Types.ObjectId, ref: 'User',
    required: function receiverRequiredForCash() { return this.paymentMethod === 'Cash'; }
  },
  status: { type: String, enum: ['Pending Verification', 'Verified', 'Rejected'], default: 'Pending Verification', required: true },
  submittedAt: { type: Date, default: Date.now },
  verifiedAt: Date,
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, {
  timestamps: true,
  versionKey: false,
  toJSON: { transform(_document, result) { delete result.receiptImage; return result; } }
});

feePaymentSchema.index({ student: 1, submittedAt: -1 });
feePaymentSchema.index({ obligation: 1, status: 1 });
feePaymentSchema.index({ receiptNumber: 1 }, { unique: true, sparse: true });
feePaymentSchema.index(
  { cashIdempotencyKey: 1 },
  { unique: true, partialFilterExpression: { cashIdempotencyKey: { $type: 'string' } } }
);

export default mongoose.models.FeePayment || mongoose.model('FeePayment', feePaymentSchema);
