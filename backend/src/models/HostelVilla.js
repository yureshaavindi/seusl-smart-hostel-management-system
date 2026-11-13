import mongoose from 'mongoose';

const hostelVillaSchema = new mongoose.Schema({
  hostelType: { type: String, enum: ['male', 'female'], required: true },
  name: { type: String, required: true, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'] },
  genderCategory: { type: String, enum: ['unconfigured', 'girls', 'boys'], required: true },
  wardenRegistrationCode: { type: String, trim: true, uppercase: true, maxlength: 8, default: '' }
}, { timestamps: true, versionKey: false });

hostelVillaSchema.index({ hostelType: 1, name: 1 }, { unique: true });
export default mongoose.models.HostelVilla || mongoose.model('HostelVilla', hostelVillaSchema);
