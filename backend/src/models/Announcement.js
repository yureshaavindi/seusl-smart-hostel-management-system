import mongoose from 'mongoose';

const announcementSchema = new mongoose.Schema({
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorRole: { type: String, enum: ['admin', 'warden'], required: true },
  title: { type: String, required: true, trim: true, minlength: 3, maxlength: 150 },
  content: { type: String, required: true, trim: true, minlength: 1, maxlength: 5000 },
  targetAudience: { type: String, enum: ['all', 'students', 'wardens'], required: true },
  hostelType: { type: String, enum: ['male', 'female'] },
  villa: { type: String, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'] }
}, { timestamps: true, versionKey: false });

announcementSchema.index({ targetAudience: 1, hostelType: 1, villa: 1, createdAt: -1 });
announcementSchema.index({ author: 1, createdAt: -1 });

export default mongoose.models.Announcement || mongoose.model('Announcement', announcementSchema);
