import test from 'node:test';
import assert from 'node:assert/strict';
import feeRoutes from '../src/routes/fees.js';
import FeePayment from '../src/models/FeePayment.js';
import AnnualFeeObligation from '../src/models/AnnualFeeObligation.js';
import DemoFeeTransaction from '../src/models/DemoFeeTransaction.js';
import PortalNotification from '../src/models/PortalNotification.js';
import { summarizeObligation } from '../src/services/annualFees.js';

// Exercise the actual route handler without a connection or authentication
// mocks; authentication and role middleware remain covered by API tests.
const handler = feeRoutes.stack.find(layer => layer.route?.path === '/admin/fees/payments/:id/review').route.stack.at(-1).handle;
const paymentId = '000000000000000000000001';
const firstAdmin = '000000000000000000000002';
const secondAdmin = '000000000000000000000003';

function fixture(t, fields = {}) {
  const payment = { _id: paymentId, student: '000000000000000000000004', amount: 125, paymentMethod: 'Student Submission', status: 'Pending Verification', ...fields };
  const writes = [], notifications = [], warnings = [];
  for (const model of [AnnualFeeObligation, FeePayment, DemoFeeTransaction]) t.mock.method(model, 'init', async () => {});
  t.mock.method(FeePayment, 'findOne', () => { throw new Error('Review must use a conditional write, not a read followed by save'); });
  t.mock.method(FeePayment, 'findOneAndUpdate', async (filter, update, options) => {
    writes.push({ filter, update, options });
    if (filter._id !== payment._id || filter.status !== payment.status || filter.paymentMethod.$ne === payment.paymentMethod) return null;
    Object.assign(payment, update.$set);
    return { ...payment };
  });
  t.mock.method(PortalNotification, 'create', async value => { notifications.push(value); return value; });
  t.mock.method(console, 'warn', (...args) => warnings.push(args));
  async function review(status = 'Verified', admin = firstAdmin, id = paymentId) {
    const result = { status: 200 };
    const res = {
      status(value) { result.status = value; return this; },
      json(value) { result.body = value; return this; }
    };
    await handler({ params: { id }, body: { status }, user: { _id: admin } }, res, error => { result.error = error; });
    return result;
  }
  return { payment, writes, notifications, warnings, review };
}

for (const status of ['Verified', 'Rejected']) {
  test(`payment review atomically records ${status} with reviewer metadata`, async t => {
    const f = fixture(t);
    const before = Date.now();
    const response = await f.review(status);
    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.notificationDelivered, true);
    assert.equal(response.body.payment.status, status);
    assert.equal(f.payment.verifiedBy, firstAdmin);
    assert.ok(f.payment.verifiedAt instanceof Date);
    assert.ok(f.payment.verifiedAt.getTime() >= before && f.payment.verifiedAt.getTime() <= Date.now());
    assert.deepEqual(f.writes[0].filter, { _id: paymentId, paymentMethod: { $ne: 'Demo Card' }, status: 'Pending Verification' });
    assert.deepEqual(f.writes[0].options, { new: true, runValidators: true });
    assert.deepEqual(Object.keys(f.writes[0].update.$set).sort(), ['status', 'verifiedAt', 'verifiedBy']);
    assert.equal(f.notifications.length, 1);
    assert.equal(f.notifications[0].recipient, f.payment.student);
    assert.equal(f.notifications[0].payment, paymentId);
    assert.equal(f.notifications[0].title, `Payment ${status.toLowerCase()}`);
    assert.equal(f.payment.amount, 125);
    assert.equal(summarizeObligation({ annualStudentFee: 500, status: 'Active' }, [f.payment]).outstandingAmount, status === 'Verified' ? 375 : 500);
  });

  test(`duplicate and conflicting requests cannot overwrite ${status}`, async t => {
    const f = fixture(t);
    await f.review(status);
    const winner = { ...f.payment };
    for (const nextStatus of ['Verified', 'Rejected']) {
      const duplicate = await f.review(nextStatus, secondAdmin);
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.body.success, false);
      assert.deepEqual(f.payment, winner);
    }
    assert.equal(f.notifications.length, 1);
  });

  test(`${status} remains successful when notification delivery fails`, async t => {
    const f = fixture(t);
    t.mock.method(PortalNotification, 'create', async () => { throw new Error('Sensitive notification failure detail'); });
    const response = await f.review(status);
    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    assert.equal(response.body.notificationDelivered, false);
    assert.match(response.body.warning, /decision was saved/);
    assert.equal(f.payment.status, status);
    const winner = { ...f.payment };
    assert.equal((await f.review(status, secondAdmin)).status, 409);
    assert.deepEqual(f.payment, winner);
    assert.equal(f.warnings.length, 1);
    assert.doesNotMatch(JSON.stringify([response.body, f.warnings]), /Sensitive notification failure detail/);
  });
}

for (const decisions of [['Verified', 'Verified'], ['Verified', 'Rejected'], ['Rejected', 'Rejected']]) {
  test(`competing ${decisions.join('/')} requests have one winner with a conditional-write stub`, async t => {
    const f = fixture(t);
    const responses = await Promise.all([f.review(decisions[0]), f.review(decisions[1], secondAdmin)]);
    assert.deepEqual(responses.map(item => item.status).sort(), [200, 409]);
    const winner = responses.find(item => item.status === 200).body.payment;
    assert.equal(f.payment.status, winner.status);
    assert.equal(f.payment.verifiedBy, winner.verifiedBy);
    assert.equal(f.payment.verifiedAt.getTime(), winner.verifiedAt.getTime());
    assert.equal(f.notifications.length, 1);
  });
}

test('verified cash and demo payments cannot be reviewed', async t => {
  for (const fields of [{ status: 'Verified', paymentMethod: 'Cash' }, { paymentMethod: 'Demo Card' }]) {
    await t.test(fields.paymentMethod, async child => {
      const f = fixture(child, fields);
      const original = { ...f.payment };
      assert.equal((await f.review('Rejected')).status, 409);
      assert.deepEqual(f.payment, original);
      assert.equal(f.notifications.length, 0);
    });
  }
});

test('invalid identifiers and decisions are rejected before database writes', async t => {
  const f = fixture(t);
  assert.equal((await f.review('Verified', firstAdmin, 'invalid')).status, 400);
  assert.equal((await f.review('Pending Verification')).status, 400);
  assert.equal(f.writes.length, 0);
});

test('missing payments return conflict without notification creation', async t => {
  const f = fixture(t);
  assert.equal((await f.review('Verified', firstAdmin, secondAdmin)).status, 409);
  assert.equal(f.notifications.length, 0);
});

test('a failed payment update propagates an error without claiming success', async t => {
  const f = fixture(t);
  const failure = new Error('Injected payment database failure');
  t.mock.method(FeePayment, 'findOneAndUpdate', async () => { throw failure; });
  const response = await f.review();
  assert.equal(response.error, failure);
  assert.equal(response.body, undefined);
  assert.equal(f.payment.status, 'Pending Verification');
  assert.equal(f.notifications.length, 0);
});
