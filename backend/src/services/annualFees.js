import AnnualFeeObligation from '../models/AnnualFeeObligation.js';
import DemoFeeTransaction from '../models/DemoFeeTransaction.js';
import FeePayment from '../models/FeePayment.js';
import HostelPaymentSetting from '../models/HostelPaymentSetting.js';

const defaultFeeConfigurations = [
  ...['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4'].map(villa => ({ villa, roomType: 'Quad', standardCapacity: 4, annualRoomFee: 2000 })),
  { villa: 'Villa 5', roomType: 'Double', standardCapacity: 2, annualRoomFee: 1000 },
  { villa: 'Villa 5', roomType: 'Single', standardCapacity: 1, annualRoomFee: 500 }
];

export function defaultPaymentSettings(academicYear) {
  return ['male', 'female'].flatMap(hostelType => defaultFeeConfigurations.map(configuration => ({
    academicYear, hostelType, ...configuration
  })));
}

export function configuredAcademicYear(now = new Date()) {
  const academicYear = String(process.env.ACADEMIC_YEAR || `${now.getFullYear()}/${now.getFullYear() + 1}`).trim();
  const match = /^(\d{4})\/(\d{4})$/.exec(academicYear);
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new Error('ACADEMIC_YEAR must use consecutive years, for example 2026/2027.');
  }
  return academicYear;
}

export function studentAnnualContribution(annualRoomFee, standardCapacity) {
  const fee = Number(annualRoomFee);
  const capacity = Number(standardCapacity);
  if (!Number.isSafeInteger(fee) || fee < 0 || !Number.isSafeInteger(capacity) || capacity < 1 || fee % capacity !== 0) {
    throw new RangeError('Annual room fee must be a whole amount divisible by its standard room capacity.');
  }
  return fee / capacity;
}

export function annualFeeObligationFields(student, allocation, room, academicYear = configuredAcademicYear()) {
  const allocationStudentId = allocation?.student?._id || allocation?.student;
  if (!student?._id || !allocation?._id || !room?._id || String(allocationStudentId) !== String(student._id)) {
    throw new TypeError('An existing student, allocation, and room are required to create an annual fee obligation.');
  }
  const annualRoomFee = Number(room.annualRoomFee);
  const standardCapacity = Number(room.capacity);
  return {
    student: student._id,
    registrationNumber: student.registrationNumber,
    academicYear,
    allocation: allocation._id,
    hostelType: allocation.hostelType,
    villa: allocation.villa,
    building: room.building || '',
    roomId: room.roomId,
    roomType: room.roomType,
    annualRoomFee,
    standardCapacity,
    annualStudentFee: studentAnnualContribution(annualRoomFee, standardCapacity),
    status: 'Active',
    cancelledAt: null
  };
}

export async function initializeAnnualFeeModels() {
  await Promise.all([AnnualFeeObligation.init(), FeePayment.init(), DemoFeeTransaction.init()]);
}

export async function ensureDefaultPaymentSettings(academicYear = configuredAcademicYear(), session) {
  await HostelPaymentSetting.init();
  await HostelPaymentSetting.bulkWrite(defaultPaymentSettings(academicYear).map(setting => ({
    updateOne: {
      filter: { academicYear, hostelType: setting.hostelType, villa: setting.villa, roomType: setting.roomType },
      update: { $setOnInsert: setting },
      upsert: true
    }
  })), { session, ordered: false });
}

export async function publicPaymentSettings(academicYear = configuredAcademicYear()) {
  const stored = await HostelPaymentSetting.find({ academicYear })
    .select('academicYear hostelType villa roomType standardCapacity annualRoomFee').lean();
  const byKey = new Map(stored.map(setting => {
    const safeSetting = {
      academicYear: setting.academicYear,
      hostelType: setting.hostelType,
      villa: setting.villa,
      roomType: setting.roomType,
      standardCapacity: setting.standardCapacity,
      annualRoomFee: setting.annualRoomFee
    };
    return [`${safeSetting.hostelType}:${safeSetting.villa}:${safeSetting.roomType}`, safeSetting];
  }));
  return defaultPaymentSettings(academicYear).map(setting => byKey.get(`${setting.hostelType}:${setting.villa}:${setting.roomType}`) || setting);
}

export async function applyConfiguredRoomFees(rooms, academicYear = configuredAcademicYear()) {
  const settings = await publicPaymentSettings(academicYear);
  const byKey = new Map(settings.map(setting => [`${setting.hostelType}:${setting.villa}:${setting.roomType}`, setting]));
  return rooms.map(room => {
    const setting = byKey.get(`${room.hostelType}:${room.villa}:${room.roomType}`);
    return setting ? { ...room, annualRoomFee: setting.annualRoomFee } : room;
  });
}

async function configuredRoomFee(room, academicYear, session) {
  await ensureDefaultPaymentSettings(academicYear, session);
  const query = HostelPaymentSetting.findOne({
    academicYear,
    hostelType: room.hostelType,
    villa: room.villa,
    roomType: room.roomType
  }).lean();
  if (session) query.session(session);
  return (await query) || { annualRoomFee: room.annualRoomFee, standardCapacity: room.capacity };
}

// The unique student/year index makes this safe to call from approval, allocation
// reconciliation, and the repeatable backfill. Existing obligations are immutable
// fee snapshots; only a missing obligation is created from the current setting.
export async function syncAnnualFeeObligation({ student, allocation, room, academicYear = configuredAcademicYear(), session }) {
  const existingQuery = AnnualFeeObligation.findOne({ student: student._id, academicYear }).lean();
  if (session) existingQuery.session(session);
  const existing = await existingQuery;
  if (existing) return { obligation: existing, created: false };

  // Mongoose documents do not reliably expose schema fields through object
  // spread. Preserve the room identity explicitly when creating the snapshot.
  const roomData = typeof room?.toObject === 'function' ? room.toObject() : room;
  const setting = await configuredRoomFee({ ...roomData, hostelType: allocation.hostelType, villa: allocation.villa }, academicYear, session);
  const fields = annualFeeObligationFields(student, allocation, {
    ...roomData,
    _id: room?._id,
    annualRoomFee: setting.annualRoomFee,
    capacity: setting.standardCapacity
  }, academicYear);
  const result = await AnnualFeeObligation.updateOne(
    { student: fields.student, academicYear },
    { $setOnInsert: fields },
    { upsert: true, runValidators: true, session }
  );
  const query = AnnualFeeObligation.findOne({ student: fields.student, academicYear });
  if (session) query.session(session);
  const obligation = await query;
  return { obligation, created: result.upsertedCount === 1 };
}

export async function cancelAnnualFeeObligation({ student, academicYear = configuredAcademicYear(), session }) {
  return AnnualFeeObligation.updateOne(
    { student, academicYear, status: 'Active' },
    { $set: { status: 'Cancelled', cancelledAt: new Date() } },
    { session }
  );
}

export function summarizeObligation(obligation, payments) {
  const verifiedPaidAmount = payments
    // Keep historical demo receipts for audit, but exclude them from real accounting.
    .filter(payment => payment.paymentMethod !== 'Demo Card' && payment.status === 'Verified')
    .reduce((total, payment) => total + Number(payment.amount || 0), 0);
  return {
    ...obligation,
    verifiedPaidAmount,
    outstandingAmount: obligation.status === 'Cancelled' ? 0 : Math.max(0, obligation.annualStudentFee - verifiedPaidAmount),
    paymentStatus: obligation.status === 'Cancelled'
      ? 'Cancelled'
      : verifiedPaidAmount >= obligation.annualStudentFee
        ? 'Paid'
        : verifiedPaidAmount > 0
          ? 'Partially Paid'
          : 'Unpaid'
  };
}
