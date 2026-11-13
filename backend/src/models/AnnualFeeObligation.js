import mongoose from 'mongoose';

const annualFeeObligationSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  registrationNumber: { type: String, required: true, trim: true, uppercase: true },
  academicYear: { type: String, required: true, match: /^\d{4}\/\d{4}$/ },
  allocation: { type: mongoose.Schema.Types.ObjectId, ref: 'Allocation', required: true },
  hostelType: { type: String, enum: ['male', 'female'], required: true },
  villa: { type: String, required: true },
  building: { type: String, default: '' },
  roomId: { type: String, required: true },
  roomType: { type: String, enum: ['Quad', 'Double', 'Single'], required: true },
  annualRoomFee: { type: Number, required: true, min: 0 },
  standardCapacity: { type: Number, required: true, min: 1, max: 4 },
  annualStudentFee: { type: Number, required: true, min: 0 },
  paymentWriteVersion: { type: Number, default: 0, select: false },
  status: { type: String, enum: ['Active', 'Cancelled'], default: 'Active', required: true },
  cancelledAt: Date
}, { timestamps: true, versionKey: false });

annualFeeObligationSchema.index({ student: 1, academicYear: 1 }, { unique: true });
annualFeeObligationSchema.index({ hostelType: 1, villa: 1, academicYear: 1, status: 1 });

export default mongoose.models.AnnualFeeObligation || mongoose.model('AnnualFeeObligation', annualFeeObligationSchema);
