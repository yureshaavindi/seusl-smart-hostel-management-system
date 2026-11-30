import mongoose from 'mongoose';

const wardenRoomSchema = new mongoose.Schema({
  hostelType: { type: String, enum: ['male', 'female'], required: true },
  villa: { type: String, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'], required: true },
  roomNumber: { type: String, enum: ['V1', 'V2', 'V3', 'V4', 'V5'], required: true },
  warden: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  active: { type: Boolean, default: true, required: true },
  messageRoutingVersion: { type: Number, select: false },
  assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true, versionKey: false });

wardenRoomSchema.index({ hostelType: 1, villa: 1 }, { unique: true });
wardenRoomSchema.index({ warden: 1 }, { unique: true, sparse: true });

export default mongoose.models.WardenRoom || mongoose.model('WardenRoom', wardenRoomSchema);
