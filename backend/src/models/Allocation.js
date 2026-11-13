import mongoose from 'mongoose';

const allocationSchema = new mongoose.Schema({
  hostelType: { type: String, enum: ['male', 'female'] },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'HostelRoom', required: true },
  roomId: { type: String, required: true },
  villa: { type: String, required: true },
  // Villas 1–4 do not have separate building codes; Villa 5 allocations must name H1/H2/H3.
  building: {
    type: String,
    trim: true,
    default: '',
    required: function buildingRequiredForVillaFive() { return this.villa === 'Villa 5'; }
  },
  floor: { type: Number, required: true },
  roomNumber: { type: String, required: true },
  bedNumber: { type: String, required: true },
  status: { type: String, enum: ['Active', 'Released'], default: 'Active', required: true },
  allocatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  allocatedAt: { type: Date, default: Date.now },
  releasedAt: Date
}, { timestamps: true, versionKey: false });

allocationSchema.index({ roomId: 1, bedNumber: 1 }, { unique: true, partialFilterExpression: { status: 'Active' } });
allocationSchema.index({ student: 1 }, { unique: true, partialFilterExpression: { status: 'Active' } });
allocationSchema.index({ villa: 1, status: 1 });
export default mongoose.models.Allocation || mongoose.model('Allocation', allocationSchema);
