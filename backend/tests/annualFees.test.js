import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import AnnualFeeObligation from '../src/models/AnnualFeeObligation.js';
import DemoFeeTransaction from '../src/models/DemoFeeTransaction.js';
import FeePayment from '../src/models/FeePayment.js';
import HostelPaymentSetting from '../src/models/HostelPaymentSetting.js';
import HostelRoom from '../src/models/HostelRoom.js';
import { annualFeeObligationFields, configuredAcademicYear, defaultPaymentSettings, studentAnnualContribution, summarizeObligation, syncAnnualFeeObligation } from '../src/services/annualFees.js';

test('default payment settings preserve both hostel sections and current fees', () => {
  const settings = defaultPaymentSettings('2026/2027');
  assert.equal(settings.length, 12);
  assert.deepEqual(settings.filter(item => item.villa !== 'Villa 5').map(item => [item.roomType, item.standardCapacity, item.annualRoomFee]), Array(8).fill(['Quad', 4, 2000]));
  assert.deepEqual(settings.filter(item => item.villa === 'Villa 5').slice(0, 2).map(item => [item.roomType, item.standardCapacity, item.annualRoomFee]), [['Double', 2, 1000], ['Single', 1, 500]]);
  assert.deepEqual([...new Set(settings.map(item => item.hostelType))].sort(), ['female', 'male']);
});

test('payment settings enforce whole amounts, capacity divisibility, and uniqueness', async () => {
  const setting = new HostelPaymentSetting({ academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', standardCapacity: 4, annualRoomFee: 2000 });
  await assert.doesNotReject(() => setting.validate());
  for (const fields of [{ annualRoomFee: 1001 }, { annualRoomFee: 1.5 }, { standardCapacity: 0 }, { standardCapacity: 2.5 }]) {
    const invalid = new HostelPaymentSetting({ ...setting.toObject(), ...fields, _id: undefined });
    await assert.rejects(() => invalid.validate());
  }
  const uniqueKey = HostelPaymentSetting.schema.indexes().find(([keys, options]) =>
    keys.academicYear === 1 && keys.hostelType === 1 && keys.villa === 1 && keys.roomType === 1 && options.unique
  );
  assert.ok(uniqueKey, 'MongoDB must prevent duplicate settings for the same academic year, hostel, villa, and room type');
});

test('annual contribution uses configured room fee divided by standard capacity', () => {
  assert.equal(studentAnnualContribution(2000, 4), 500);
  assert.equal(studentAnnualContribution(1000, 2), 500);
  assert.equal(studentAnnualContribution(500, 1), 500);
  assert.throws(() => studentAnnualContribution(1000, 3), /divisible/);
});

test('allocation creates an annual fee obligation snapshot for its academic year', () => {
  const studentId = new mongoose.Types.ObjectId();
  const allocation = { _id: new mongoose.Types.ObjectId(), student: studentId, hostelType: 'female', villa: 'Villa 1' };
  const room = { _id: new mongoose.Types.ObjectId(), roomId: 'F-V1-F1-R001', villa: 'Villa 1', building: '', roomType: 'Quad', annualRoomFee: 2000, capacity: 4 };
  const snapshot = annualFeeObligationFields({ _id: studentId, registrationNumber: 'SEU/IS/20/ICT/003' }, allocation, room, '2026/2027');
  assert.equal(snapshot.registrationNumber, 'SEU/IS/20/ICT/003');
  assert.equal(snapshot.academicYear, '2026/2027');
  assert.equal(snapshot.annualRoomFee, 2000);
  assert.equal(snapshot.standardCapacity, 4);
  assert.equal(snapshot.annualStudentFee, 500);
});

test('existing obligations preserve their historical fee snapshot during sync', async t => {
  const studentId = new mongoose.Types.ObjectId();
  const allocation = { _id: new mongoose.Types.ObjectId(), student: studentId, hostelType: 'female', villa: 'Villa 1' };
  const room = { _id: new mongoose.Types.ObjectId(), roomId: 'F-V1-F1-R003', villa: 'Villa 1', building: '', roomType: 'Quad', annualRoomFee: 3000, capacity: 4 };
  const historical = { _id: new mongoose.Types.ObjectId(), student: studentId, academicYear: '2026/2027', annualRoomFee: 2000, annualStudentFee: 500 };
  const findOne = t.mock.method(AnnualFeeObligation, 'findOne', () => ({ lean: async () => historical }));
  const updateOne = t.mock.method(AnnualFeeObligation, 'updateOne', async () => { throw new Error('Existing obligations must not be written'); });
  const result = await syncAnnualFeeObligation({ student: { _id: studentId, registrationNumber: 'SEU/TEST/001' }, allocation, room, academicYear: '2026/2027' });
  assert.equal(result.created, false);
  assert.equal(result.obligation.annualRoomFee, 2000);
  assert.equal(result.obligation.annualStudentFee, 500);
  assert.equal(findOne.mock.callCount(), 1);
  assert.equal(updateOne.mock.callCount(), 0);
});

test('annual fee snapshot accepts a populated student reference on the allocation', () => {
  const studentId = new mongoose.Types.ObjectId();
  const student = { _id: studentId, registrationNumber: 'SEU/IS/20/ICT/004' };
  const allocation = { _id: new mongoose.Types.ObjectId(), student, hostelType: 'female', villa: 'Villa 1' };
  const room = { _id: new mongoose.Types.ObjectId(), roomId: 'F-V1-F1-R002', villa: 'Villa 1', building: '', roomType: 'Quad', annualRoomFee: 2000, capacity: 4 };
  const snapshot = annualFeeObligationFields(student, allocation, room, '2026/2027');
  assert.equal(snapshot.student, studentId);
  assert.equal(snapshot.annualStudentFee, 500);
});

test('sync preserves a Mongoose room identity when creating the fee obligation', async t => {
  const studentId = new mongoose.Types.ObjectId();
  const allocationId = new mongoose.Types.ObjectId();
  const room = new HostelRoom({
    roomId: 'F-V1-F1-R005', hostelType: 'female', villa: 'Villa 1', building: '', floor: 1,
    roomNumber: '005', roomType: 'Quad', capacity: 4, annualRoomFee: 2000, occupiedBeds: 1
  });
  const allocation = { _id: allocationId, student: studentId, hostelType: 'female', villa: 'Villa 1' };
  const created = { _id: new mongoose.Types.ObjectId(), student: studentId, annualRoomFee: 2000, annualStudentFee: 500 };
  let obligationLookup = 0;
  t.mock.method(AnnualFeeObligation, 'findOne', () => ({
    lean: async () => obligationLookup++ === 0 ? null : created,
    then(resolve, reject) { return Promise.resolve(created).then(resolve, reject); }
  }));
  t.mock.method(AnnualFeeObligation, 'updateOne', async (_filter, update) => {
    assert.equal(String(update.$setOnInsert.allocation), String(allocationId));
    assert.equal(String(update.$setOnInsert.roomId), room.roomId);
    return { upsertedCount: 1 };
  });
  t.mock.method(HostelPaymentSetting, 'init', async () => {});
  t.mock.method(HostelPaymentSetting, 'bulkWrite', async () => {});
  t.mock.method(HostelPaymentSetting, 'findOne', () => ({ lean: async () => ({ annualRoomFee: 2000, standardCapacity: 4 }) }));

  const result = await syncAnnualFeeObligation({
    student: { _id: studentId, registrationNumber: 'SEU/TEST/005' }, allocation, room, academicYear: '2026/2027'
  });
  assert.equal(result.created, true);
  assert.equal(result.obligation.annualStudentFee, 500);
});

test('database uniqueness prevents duplicate annual obligations for a student/year', () => {
  const uniqueKey = AnnualFeeObligation.schema.indexes().find(([keys, options]) => keys.student === 1 && keys.academicYear === 1 && options.unique);
  assert.ok(uniqueKey, 'MongoDB must enforce one obligation per student per academic year');
});

test('cash payment records require a unique receipt number and store the receiving warden and date', async () => {
  const receiptIndex = FeePayment.schema.indexes().find(([keys, options]) => keys.receiptNumber === 1 && options.unique && options.sparse);
  assert.ok(receiptIndex, 'MongoDB must enforce unique cash receipt numbers');
  assert.ok(FeePayment.schema.path('paymentMethod').enumValues.includes('Cash'));
  const cashPayment = new FeePayment({
    student: new mongoose.Types.ObjectId(),
    obligation: new mongoose.Types.ObjectId(),
    amount: 100,
    paymentMethod: 'Cash'
  });
  const idempotencyIndex = FeePayment.schema.indexes().find(([keys, options]) =>
    keys.cashIdempotencyKey === 1 && options.unique && options.partialFilterExpression?.cashIdempotencyKey?.$type === 'string'
  );
  assert.ok(idempotencyIndex, 'MongoDB must enforce unique cash idempotency keys without affecting legacy records');
  const validation = await cashPayment.validate().catch(error => error);
  for (const field of ['receiptNumber', 'paymentDate', 'receivedBy']) {
    assert.ok(validation.errors[field], `${field} is required by cash payment records`);
  }
  cashPayment.set({
    receiptNumber: ' cash-001 ',
    cashIdempotencyKey: crypto.randomUUID(),
    notes: 'Cash desk',
    paymentDate: new Date('2026-11-07T00:00:00Z'),
    receivedBy: new mongoose.Types.ObjectId()
  });
  assert.equal(cashPayment.receiptNumber, 'CASH-001');
  await assert.doesNotReject(() => cashPayment.validate());
});

test('demo transactions are explicitly labeled, idempotent per student, and retain all simulated outcomes', async () => {
  const idempotencyIndex = DemoFeeTransaction.schema.indexes().find(([keys, options]) =>
    keys.student === 1 && keys.idempotencyKey === 1 && options.unique
  );
  assert.ok(idempotencyIndex, 'MongoDB must enforce per-student idempotency keys');
  assert.deepEqual(DemoFeeTransaction.schema.path('status').enumValues, ['Pending', 'Success', 'Failed', 'Cancelled']);
  const transaction = new DemoFeeTransaction({
    transactionId: 'DEMO-test-transaction',
    idempotencyKey: 'b2784ed6-5f6e-4d3e-b607-ae748c15e242',
    student: new mongoose.Types.ObjectId(),
    obligation: new mongoose.Types.ObjectId(),
    registrationNumber: 'SEU/IS/21/ICT/001',
    hostelType: 'female',
    villa: 'Villa 1',
    academicYear: '2026/2027',
    paymentMethod: 'demo_card',
    amount: 200,
    isDemo: true,
    expiresAt: new Date(Date.now() + 60_000)
  });
  await assert.doesNotReject(() => transaction.validate());
  assert.equal(transaction.isDemo, true);
  assert.equal(transaction.paymentMethod, 'demo_card');
});

test('academic year defaults to the calendar year pair and rejects invalid configuration', () => {
  const original = process.env.ACADEMIC_YEAR;
  try {
    delete process.env.ACADEMIC_YEAR;
    assert.equal(configuredAcademicYear(new Date('2026-11-07T00:00:00Z')), '2026/2027');
    process.env.ACADEMIC_YEAR = '2026/2028';
    assert.throws(() => configuredAcademicYear(), /consecutive years/);
  } finally {
    if (original === undefined) delete process.env.ACADEMIC_YEAR;
    else process.env.ACADEMIC_YEAR = original;
  }
});


test('real balances ignore historical demo receipts in every status', () => {
  const obligation = { annualStudentFee: 500, status: 'Active' };
  const demos = ['Verified', 'Pending Verification', 'Rejected'].map(status => ({
    paymentMethod: 'Demo Card', amount: 500, status
  }));
  const unpaid = summarizeObligation(obligation, demos);
  assert.equal(unpaid.verifiedPaidAmount, 0);
  assert.equal(unpaid.outstandingAmount, 500);
  assert.equal(unpaid.paymentStatus, 'Unpaid');
  const partial = summarizeObligation(obligation, [...demos,
    { paymentMethod: 'Cash', amount: 125, status: 'Verified' },
    { amount: 75, status: 'Verified' }, // Legacy real receipts have no method.
    { amount: 100, status: 'Pending Verification' },
    { amount: 100, status: 'Rejected' }
  ]);
  assert.equal(partial.verifiedPaidAmount, 200);
  assert.equal(partial.outstandingAmount, 300);
  assert.equal(partial.paymentStatus, 'Partially Paid');
  assert.equal(summarizeObligation(obligation, [{ amount: 500, status: 'Verified' }, ...demos]).paymentStatus, 'Paid');
  const cancelled = summarizeObligation({ ...obligation, status: 'Cancelled' }, demos);
  assert.equal(cancelled.outstandingAmount, 0);
  assert.equal(cancelled.paymentStatus, 'Cancelled');
});
