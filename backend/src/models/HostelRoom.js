import mongoose from 'mongoose';

const hostelRoomSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true, trim: true },
  // Optional for legacy room records. New inventory always carries male/female.
  hostelType: { type: String, enum: ['male', 'female'] },
  villa: { type: String, required: true, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'] },
  building: { type: String, default: '' },
  floor: { type: Number, required: true, min: 0, max: 4 },
  roomNumber: { type: String, required: true },
  roomType: { type: String, required: true, enum: ['Quad', 'Double', 'Single'] },
  capacity: { type: Number, required: true, min: 1, max: 4 },
  annualRoomFee: { type: Number, required: true, min: 0 },
  occupiedBeds: { type: Number, default: 0, min: 0 }
}, { timestamps: true, versionKey: false });

// Keep this definition aligned with the already-deployed Atlas index. Changing
// the partial filter while keeping the same generated index name causes MongoDB
// IndexKeySpecsConflict (86) during inventory initialization.
hostelRoomSchema.index({ hostelType: 1, villa: 1, building: 1, floor: 1, roomNumber: 1 }, { unique: true, partialFilterExpression: { hostelType: { $in: ['male', 'female'] } } });
export default mongoose.models.HostelRoom || mongoose.model('HostelRoom', hostelRoomSchema);
