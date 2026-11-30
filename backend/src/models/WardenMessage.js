import mongoose from 'mongoose';

export const pendingWardenAssignment = 'Pending Assignment';

const threadMessageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  senderRole: { type: String, enum: ['student', 'warden'], required: true },
  text: { type: String, required: true, trim: true, maxlength: 5000 },
  createdAt: { type: Date, default: Date.now }
}, { _id: true });

const wardenMessageSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  warden: {
    type: mongoose.Schema.Types.ObjectId, ref: 'User',
    required() { return this.status !== pendingWardenAssignment; }
  },
  hostelType: { type: String, enum: ['male', 'female'], required: true },
  villa: { type: String, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'], required: true },
  subject: { type: String, required: true, trim: true, minlength: 2, maxlength: 150 },
  messages: { type: [threadMessageSchema], required: true, validate: value => value.length > 0 },
  status: { type: String, enum: [pendingWardenAssignment, 'New', 'Read', 'Replied'], default: 'New' },
  wardenReadAt: { type: Date },
  studentReadAt: { type: Date },
  studentDeletedAt: { type: Date },
  wardenDeletedAt: { type: Date },
  lastMessageAt: { type: Date, default: Date.now }
}, { timestamps: true, versionKey: false });

wardenMessageSchema.index({ student: 1, lastMessageAt: -1 });
wardenMessageSchema.index({ warden: 1, hostelType: 1, villa: 1, lastMessageAt: -1 });
wardenMessageSchema.index({ hostelType: 1, villa: 1, status: 1 }, {
  partialFilterExpression: { status: pendingWardenAssignment }
});
export default mongoose.models.WardenMessage || mongoose.model('WardenMessage', wardenMessageSchema);
