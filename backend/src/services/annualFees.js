import AnnualFeeObligation from '../models/AnnualFeeObligation.js';
import DemoFeeTransaction from '../models/DemoFeeTransaction.js';
import FeePayment from '../models/FeePayment.js';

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

// The unique student/year index makes this safe to call from approval, allocation
// reconciliation, and the repeatable backfill. Updating a room in a later
// allocation preserves all FeePayment records linked to the same obligation.
export async function syncAnnualFeeObligation({ student, allocation, room, academicYear = configuredAcademicYear(), session }) {
  const fields = annualFeeObligationFields(student, allocation, room, academicYear);
  const result = await AnnualFeeObligation.updateOne(
    { student: fields.student, academicYear },
    { $set: fields },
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
