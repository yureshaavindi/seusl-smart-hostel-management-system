import mongoose from 'mongoose';

const hostelRuleSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, minlength: 3, maxlength: 150 },
  description: { type: String, required: true, trim: true, minlength: 5, maxlength: 3000 },
  category: { type: String, enum: ['Safety', 'Conduct', 'Facilities', 'Cleanliness', 'Visitors', 'Other'], required: true },
  hostelType: { type: String, enum: ['male', 'female'], default: null },
  villa: { type: String, enum: ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'], default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  published: { type: Boolean, default: true, required: true },
  important: { type: Boolean, default: false, required: true },
  notificationVersion: { type: Number, default: 1, min: 1, required: true }
}, { timestamps: true, versionKey: false });

hostelRuleSchema.index({ published: 1, hostelType: 1, villa: 1, category: 1 });
hostelRuleSchema.index({ createdBy: 1, createdAt: -1 });

export default mongoose.models.HostelRule || mongoose.model('HostelRule', hostelRuleSchema);
