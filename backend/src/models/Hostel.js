import mongoose from 'mongoose';

const hostelSchema = new mongoose.Schema({
  hostelType: { type: String, enum: ['male', 'female'], required: true, unique: true },
  name: { type: String, required: true, unique: true }
}, { timestamps: true, versionKey: false });

export default mongoose.models.Hostel || mongoose.model('Hostel', hostelSchema);
