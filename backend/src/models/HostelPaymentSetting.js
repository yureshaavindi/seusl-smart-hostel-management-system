import mongoose from 'mongoose';

const villaNames = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const roomTypes = ['Quad', 'Double', 'Single'];

function standardCapacityFromContext(context) {
  if (context instanceof mongoose.Query) {
    const update = context.getUpdate() || {};
    return context.get('standardCapacity') ?? update.$set?.standardCapacity ?? update.standardCapacity;
  }
  return context.standardCapacity;
}

const hostelPaymentSettingSchema = new mongoose.Schema({
  academicYear: { type: String, required: true, match: /^\d{4}\/\d{4}$/ },
  hostelType: { type: String, enum: ['male', 'female'], required: true },
  villa: { type: String, enum: villaNames, required: true },
  roomType: { type: String, enum: roomTypes, required: true },
  standardCapacity: {
    type: Number,
    required: true,
    min: 1,
    validate: { validator: Number.isSafeInteger, message: 'Standard room capacity must be a positive whole number.' }
  },
  annualRoomFee: {
    type: Number,
    required: true,
    min: 0,
    validate: { validator: Number.isSafeInteger, message: 'Annual room fee must be a nonnegative whole number.' }
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true, versionKey: false });

hostelPaymentSettingSchema.path('annualRoomFee').validate(function feeDividesByCapacity(value) {
  const standardCapacity = standardCapacityFromContext(this);
  return Number.isSafeInteger(standardCapacity) && standardCapacity > 0 && value % standardCapacity === 0;
}, 'Annual room fee must divide evenly by standard room capacity.');

// Query validators do not automatically load fields omitted from an update.
// Copy the existing capacity into the update first so changing only annualRoomFee
// still validates against the stored room capacity.
hostelPaymentSettingSchema.pre('findOneAndUpdate', async function preserveCapacityForValidation() {
  const update = this.getUpdate() || {};
  const updateSet = update.$set || (update.$set = {});
  if (updateSet.standardCapacity === undefined && update.standardCapacity === undefined) {
    const existing = await this.model.findOne(this.getQuery()).select('standardCapacity').lean();
    if (existing?.standardCapacity !== undefined) updateSet.standardCapacity = existing.standardCapacity;
  }
  this.setUpdate(update);
});

hostelPaymentSettingSchema.index({ academicYear: 1, hostelType: 1, villa: 1, roomType: 1 }, { unique: true });

export default mongoose.models.HostelPaymentSetting || mongoose.model('HostelPaymentSetting', hostelPaymentSettingSchema);
