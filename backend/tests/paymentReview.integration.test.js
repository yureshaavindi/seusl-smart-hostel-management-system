import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import FeePayment from '../src/models/FeePayment.js';
import AnnualFeeObligation from '../src/models/AnnualFeeObligation.js';
import DemoFeeTransaction from '../src/models/DemoFeeTransaction.js';
import PortalNotification from '../src/models/PortalNotification.js';
import { summarizeObligation } from '../src/services/annualFees.js';

test('payment reviews are atomic against isolated MongoDB', {
  skip: !process.env.MONGODB_TEST_URI && 'MONGODB_TEST_URI unavailable; real MongoDB concurrency unverified',
  timeout: 120000
}, async t => {
  const dbName = `payment_review_test_${crypto.randomBytes(8).toString('hex')}`;
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  let server;
  try {
    // No .env, application-URI fallback, migrations, or index synchronization.
    await mongoose.connect(process.env.MONGODB_TEST_URI, {
      dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000
    });
    assert.equal(mongoose.connection.name, dbName);
    for (const model of [User, FeePayment, AnnualFeeObligation, DemoFeeTransaction, PortalNotification]) {
      await model.createCollection();
    }
    const common = {
      fullName: 'Isolated Payment Review', phone: '+94770000000', address: 'Temporary fixture',
      status: 'Approved', isActive: true, passwordHash: 'unused-test-password-hash'
    };
    const admins = await User.create([
      { ...common, role: 'admin', registrationNumber: 'TEST/REVIEW/A', email: 'review-a@example.test' },
      { ...common, role: 'admin', registrationNumber: 'TEST/REVIEW/B', email: 'review-b@example.test' }
    ]);
    const student = await User.create({
      ...common, role: 'student', gender: 'Female', hostelType: 'female',
      registrationNumber: 'SEU/TEST/26/001', email: 'review-student@example.test'
    });
    const cookies = admins.map(admin => `seusl_session=${jwt.sign({ role: 'admin', ver: 0 }, process.env.JWT_SECRET, {
      subject: String(admin._id), issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web', expiresIn: '5m'
    })}`);
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function review(payment, status, admin = 0) {
      const response = await fetch(`${base}/admin/fees/payments/${payment._id}/review`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', cookie: cookies[admin] },
        body: JSON.stringify({ status })
      });
      return { status: response.status, body: await response.json() };
    }
    const pending = fields => FeePayment.create({
      student: student._id, obligation: new mongoose.Types.ObjectId(), amount: 125,
      paymentMethod: 'Student Submission', status: 'Pending Verification', ...fields
    });

    for (const status of ['Verified', 'Rejected']) {
      await t.test(`${status} persists once and duplicates preserve reviewer and timestamp`, async () => {
        const payment = await pending();
        const response = await review(payment, status);
        assert.equal(response.status, 200);
        assert.equal(response.body.notificationDelivered, true);
        const winner = await FeePayment.findById(payment._id).lean();
        assert.equal(winner.status, status);
        assert.equal(String(winner.verifiedBy), String(admins[0]._id));
        assert.equal(winner.verifiedAt.toISOString(), response.body.payment.verifiedAt);
        for (const duplicate of ['Verified', 'Rejected']) {
          assert.equal((await review(payment, duplicate, 1)).status, 409);
          assert.deepEqual(await FeePayment.findById(payment._id).lean(), winner);
        }
        const notifications = await PortalNotification.find({ payment: payment._id }).lean();
        assert.equal(notifications.length, 1);
        assert.equal(String(notifications[0].recipient), String(student._id));
        assert.equal(notifications[0].title, `Payment ${status.toLowerCase()}`);
        assert.equal(summarizeObligation({ annualStudentFee: 500, status: 'Active' }, [winner]).outstandingAmount, status === 'Verified' ? 375 : 500);
      });
    }

    for (const decisions of [['Verified', 'Verified'], ['Verified', 'Rejected'], ['Rejected', 'Verified'], ['Rejected', 'Rejected']]) {
      await t.test(`concurrent ${decisions.join('/')} decisions produce one committed winner`, async () => {
        const payment = await pending();
        const responses = await Promise.all(decisions.map((status, admin) => review(payment, status, admin)));
        assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
        const winnerIndex = responses.findIndex(response => response.status === 200);
        const winner = responses[winnerIndex].body.payment;
        const stored = await FeePayment.findById(payment._id).lean();
        assert.equal(stored.status, decisions[winnerIndex]);
        assert.equal(String(stored.verifiedBy), String(admins[winnerIndex]._id));
        assert.equal(stored.verifiedAt.toISOString(), winner.verifiedAt);
        assert.equal(await PortalNotification.countDocuments({ payment: payment._id }), 1);
        assert.equal((await review(payment, decisions[1 - winnerIndex], 1 - winnerIndex)).status, 409);
        assert.deepEqual(await FeePayment.findById(payment._id).lean(), stored);
      });
    }

    for (const status of ['Verified', 'Rejected']) {
      await t.test(`${status} returns success and remains committed if notification creation fails`, async child => {
        const payment = await pending();
        const warnings = [];
        child.mock.method(PortalNotification, 'create', async () => { throw new Error('Injected notification failure'); });
        child.mock.method(console, 'warn', (...args) => warnings.push(args));
        const response = await review(payment, status);
        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);
        assert.equal(response.body.notificationDelivered, false);
        assert.match(response.body.warning, /decision was saved/);
        const stored = await FeePayment.findById(payment._id).lean();
        assert.equal(stored.status, status);
        assert.equal(String(stored.verifiedBy), String(admins[0]._id));
        assert.equal(stored.verifiedAt.toISOString(), response.body.payment.verifiedAt);
        assert.equal((await review(payment, status, 1)).status, 409);
        assert.deepEqual(await FeePayment.findById(payment._id).lean(), stored);
        assert.equal(await PortalNotification.countDocuments({ payment: payment._id }), 0);
        assert.equal(warnings.length, 1);
      });
    }

    await t.test('verified cash and pending demo records remain unchanged', async () => {
      const cash = await pending({
        paymentMethod: 'Cash', status: 'Verified', receiptNumber: `CASH-${crypto.randomUUID()}`,
        paymentDate: new Date(), receivedBy: admins[0]._id, verifiedAt: new Date()
      });
      const demo = await pending({ paymentMethod: 'Demo Card' });
      for (const payment of [cash, demo]) {
        const before = await FeePayment.findById(payment._id).lean();
        assert.equal((await review(payment, 'Rejected')).status, 409);
        assert.deepEqual(await FeePayment.findById(payment._id).lean(), before);
        assert.equal(await PortalNotification.countDocuments({ payment: payment._id }), 0);
      }
      assert.equal(await User.countDocuments(), 3, 'reviews preserve all fixture accounts');
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName && /^payment_review_test_[a-f0-9]{16}$/.test(dbName)) {
        await mongoose.connection.db.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  }
});
