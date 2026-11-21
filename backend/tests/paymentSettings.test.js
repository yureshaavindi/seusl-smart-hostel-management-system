import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import HostelPaymentSetting from '../src/models/HostelPaymentSetting.js';
import FeePayment from '../src/models/FeePayment.js';
import { requireRole } from '../src/middleware/auth.js';
import { summarizeObligation } from '../src/services/annualFees.js';
import adminRoutes from '../src/routes/admin.js';

const getHandler = path => {
  const layer = adminRoutes.stack.find(item => item.route?.path === path && item.route.methods.get);
  return layer.route.stack.at(-1).handle;
};
const putHandler = () => adminRoutes.stack.find(item => item.route?.path === '/payment-settings' && item.route.methods.put).route.stack.at(-1).handle;

function response() {
  const result = { status: 200 };
  return {
    result,
    res: { status(value) { result.status = value; return this; }, json(value) { result.body = value; return this; } }
  };
}

test('admin payment settings endpoints are protected from non-admin roles', () => {
  for (const role of ['student', 'warden']) {
    const next = { called: false };
    const res = { status(value) { this.code = value; return this; }, json(value) { this.body = value; return this; } };
    requireRole('admin')({ user: { role } }, res, () => { next.called = true; });
    assert.equal(res.code, 403);
    assert.equal(next.called, false);
  }
  let called = false;
  requireRole('admin')({ user: { role: 'admin' } }, {}, () => { called = true; });
  assert.equal(called, true);
});

test('payment settings use fixed supported capacities and preserve hostel separation', async t => {
  const get = await getHandler('/payment-settings');
  const saved = [
    { academicYear: '2026/2027', hostelType: 'male', villa: 'Villa 1', roomType: 'Quad', standardCapacity: 4, annualRoomFee: 2400 },
    { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', standardCapacity: 4, annualRoomFee: 2800 }
  ];
  t.mock.method(HostelPaymentSetting, 'find', () => ({ sort: () => ({ lean: async () => saved }) }));
  t.mock.method(HostelPaymentSetting, 'init', async () => {});
  t.mock.method(HostelPaymentSetting, 'bulkWrite', async () => {});
  const output = response();
  await get({ query: { academicYear: '2026/2027' } }, output.res, error => { output.result.error = error; });
  assert.equal(output.result.status, 200);
  assert.deepEqual(output.result.body.settings.map(item => [item.hostelType, item.annualRoomFee]), [['male', 2400], ['female', 2800]]);
});

test('PUT validates supported categories, whole amounts, and records administrator audit fields', async t => {
  const put = putHandler();
  const adminId = new mongoose.Types.ObjectId();
  const writes = [];
  t.mock.method(HostelPaymentSetting, 'init', async () => {});
  t.mock.method(HostelPaymentSetting, 'findOneAndUpdate', async (filter, update, options) => {
    writes.push({ filter, update, options });
    return { lean: async () => ({ ...filter, ...update.$set, ...update.$setOnInsert }) };
  });
  const output = response();
  await put({ user: { _id: adminId }, body: { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 5', roomType: 'Double', annualRoomFee: 1200 } }, output.res, error => { output.result.error = error; });
  assert.equal(output.result.status, 200);
  assert.equal(writes[0].update.$set.standardCapacity, 2);
  assert.equal(writes[0].update.$set.updatedBy, adminId);
  assert.equal(writes[0].update.$setOnInsert.createdBy, adminId);
  assert.equal(writes[0].options.upsert, true);

  for (const body of [
    { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', annualRoomFee: 1001 },
    { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Double', annualRoomFee: 1000 },
    { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', annualRoomFee: -4 },
    { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', annualRoomFee: 1.5 },
    { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', annualRoomFee: 2000, unexpected: true }
  ]) {
    const invalid = response();
    await put({ user: { _id: adminId }, body }, invalid.res, error => { invalid.result.error = error; });
    assert.equal(invalid.result.status, 400);
  }
});

test('PUT converts a Mongoose fee validation failure into a clear 400 response', async t => {
  const put = putHandler();
  t.mock.method(HostelPaymentSetting, 'init', async () => {});
  t.mock.method(HostelPaymentSetting, 'findOneAndUpdate', () => ({ lean: async () => {
    const error = new mongoose.Error.ValidationError();
    error.addError('annualRoomFee', new mongoose.Error.ValidatorError({
      path: 'annualRoomFee', message: 'Annual room fee must divide evenly by standard room capacity.'
    }));
    throw error;
  } }));
  const output = response();
  await put({
    user: { _id: new mongoose.Types.ObjectId() },
    body: { academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', annualRoomFee: 2000 }
  }, output.res, error => { output.result.error = error; });
  assert.equal(output.result.status, 400);
  assert.equal(output.result.body.message, 'Annual room fee must divide evenly by standard room capacity.');
  assert.equal(output.result.error, undefined);
});

test('payment settings do not rewrite historical payments or obligation snapshots', () => {
  const obligation = { annualStudentFee: 500, status: 'Active' };
  const receipt = new FeePayment({ student: new mongoose.Types.ObjectId(), obligation: new mongoose.Types.ObjectId(), amount: 125, status: 'Verified' });
  const before = { amount: receipt.amount, status: receipt.status };
  const summary = summarizeObligation(obligation, [receipt]);
  assert.equal(summary.verifiedPaidAmount, 125);
  assert.equal(summary.outstandingAmount, 375);
  assert.deepEqual({ amount: receipt.amount, status: receipt.status }, before);
});
