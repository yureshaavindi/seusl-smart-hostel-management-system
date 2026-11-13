export function annualStudentFee(annualRoomFee, standardCapacity) {
  const fee = Number(annualRoomFee);
  const capacity = Number(standardCapacity);
  if (!Number.isSafeInteger(fee) || fee < 0 || !Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError('Fee and capacity must be valid whole numbers');
  }
  if (fee % capacity !== 0) throw new RangeError('Annual room fee must divide evenly by standard capacity');
  return fee / capacity;
}

export function verifiedPaymentTotal(payments, obligationId) {
  return payments
    .filter(payment => payment.obligationId === obligationId && payment.paymentMethod !== 'Demo Card' && payment.status === 'Verified')
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
}

export function outstandingBalance(annualStudentFee, payments, obligationId) {
  return Math.max(0, Number(annualStudentFee) - verifiedPaymentTotal(payments, obligationId));
}

export function obligationStatus(annualStudentFee, paidAmount, dueDate, today = new Date().toISOString().slice(0, 10)) {
  if (paidAmount >= annualStudentFee) return 'Paid';
  if (paidAmount > 0) return 'Partially Paid';
  if (dueDate && dueDate < today) return 'Overdue';
  return 'Unpaid';
}

export function createAnnualObligation(obligations, allocation, assessment) {
  const duplicate = obligations.find(item => item.studentId === allocation.reg && item.academicYear === assessment.academicYear);
  if (duplicate) return { obligation: duplicate, created: false };
  const annualStudentFee = annualStudentFeeFor(assessment);
  const obligation = {
    id: `${allocation.reg}:${assessment.academicYear}`,
    studentId: allocation.reg,
    roomFeeAssessmentId: assessment.id,
    academicYear: assessment.academicYear,
    annualStudentFee,
    verifiedPaidAmount: 0,
    outstandingAmount: annualStudentFee,
    status: 'Unpaid',
    roomId: assessment.roomId
  };
  return { obligation, created: true };
}

export function annualStudentFeeFor(assessment) {
  return annualStudentFee(assessment.annualRoomFee, assessment.standardCapacity);
}

export function canAccessPaymentRecord(actor, targetStudentId, targetVilla) {
  if (!actor || actor.status !== 'Approved') return false;
  if (actor.role === 'Admin') return true;
  if (actor.role === 'Student') return actor.studentId === targetStudentId;
  if (actor.role === 'Warden') return actor.assignedVilla === targetVilla;
  return false;
}

export function canChangeFeeSettings(role) {
  return role === 'Admin';
}
