import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import AnnualFeeObligation from '../src/models/AnnualFeeObligation.js';
import FeePayment from '../src/models/FeePayment.js';
import PortalNotification from '../src/models/PortalNotification.js';
import User from '../src/models/User.js';
import { configuredAcademicYear } from '../src/services/annualFees.js';

test('scanning a student receipt suggests fields without creating or verifying a payment', {
  skip: !process.env.MONGODB_TEST_URI,
  timeout: 30_000
}, async t => {
  const database = `receipt_scan_${randomUUID().replaceAll('-', '')}`;
  const secret = randomUUID();
  const restore = { JWT_SECRET: process.env.JWT_SECRET, GEMINI_API_KEY: process.env.GEMINI_API_KEY, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  process.env.JWT_SECRET = secret;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  let server;
  t.after(async () => {
    try {
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === database) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      for (const [key, value] of Object.entries(restore)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  await mongoose.connect(process.env.MONGODB_TEST_URI, { dbName: database, serverSelectionTimeoutMS: 5000 });
  assert.equal(mongoose.connection.name, database);
  const createUser = (id, role) => User.create({
    fullName: `Test ${id}`, registrationNumber: id, email: `${id}@example.test`, role,
    phone: '000', address: 'Fixture', passwordHash: 'unused-fixture-hash',
    status: 'Approved', isActive: true, ...(role === 'student' && { hostelType: 'female', gender: 'Female' })
  });
  const [student, otherStudent, admin] = await Promise.all([
    createUser('student', 'student'), createUser('peer', 'student'), createUser('admin', 'admin')
  ]);
  const obligation = await AnnualFeeObligation.create({
    student: student._id, registrationNumber: student.registrationNumber, academicYear: configuredAcademicYear(),
    allocation: new mongoose.Types.ObjectId(), hostelType: 'female', villa: 'Villa 1', roomId: 'F-TEST',
    roomType: 'Quad', annualRoomFee: 2000, standardCapacity: 4, annualStudentFee: 500
  });

  const fetchLocal = globalThis.fetch;
  const extracted = { amount: 125, currency: 'LKR', receiptReference: 'TRANSFER-0125', receiptDate: '2026-11-29' };
  let modelResult = extracted;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\//);
    const body = JSON.parse(options.body);
    const parts = body.contents[0].parts;
    assert.equal(parts[1].inlineData.mimeType, 'image/jpeg');
    assert.equal((await sharp(Buffer.from(parts[1].inlineData.data, 'base64')).metadata()).format, 'jpeg');
    assert.match(body.systemInstruction.parts[0].text, /Never use a card number, account number/);
    calls++;
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(modelResult) }] } }] });
  });

  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/student/fees`;
  const png = await sharp({ create: { width: 48, height: 64, channels: 3, background: 'white' } }).png().toBuffer();
  const cookieFor = user => `seusl_session=${jwt.sign({ role: user.role }, secret, {
    subject: String(user._id), issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web'
  })}`;
  function scan(user, bytes = png) {
    const body = new FormData();
    body.append('receipt', new Blob([bytes], { type: 'image/png' }), 'receipt.png');
    return fetchLocal(base + '/receipt-scan', { method: 'POST', headers: user ? { Cookie: cookieFor(user) } : {}, body });
  }

  assert.equal((await scan()).status, 401);
  assert.equal((await scan(admin)).status, 403);
  const unavailable = await scan(student);
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).code, 'RECEIPT_SCAN_UNAVAILABLE');

  process.env.GEMINI_API_KEY = 'synthetic-receipt-key';
  assert.equal((await scan(otherStudent)).status, 409);
  assert.equal((await scan(student, Buffer.from('not an image'))).status, 400);
  assert.equal((await scan(student, Buffer.alloc(3 * 1024 * 1024 + 1))).status, 413);
  assert.equal(calls, 0);

  const good = await scan(student);
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await good.json()).details, extracted);
  modelResult = { ...extracted, currency: 'unknown' };
  const ambiguous = await scan(student);
  assert.equal(ambiguous.status, 200);
  assert.equal((await ambiguous.json()).details.amount, null);
  modelResult = { ...extracted, currency: 'other' };
  assert.equal((await scan(student)).status, 422);
  modelResult = { amount: null, currency: 'unknown', receiptReference: null, receiptDate: null };
  assert.equal((await scan(student)).status, 422);
  assert.equal(calls, 4);

  assert.equal(await FeePayment.countDocuments(), 0);
  assert.equal(await PortalNotification.countDocuments(), 0);
  assert.equal((await AnnualFeeObligation.findById(obligation._id).select('+paymentWriteVersion')).paymentWriteVersion, 0);

  const submitted = await fetchLocal(base + '/payments', {
    method: 'POST', headers: { Cookie: cookieFor(student), 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: extracted.amount, receiptReference: extracted.receiptReference })
  });
  assert.equal(submitted.status, 201);
  const { payment } = await submitted.json();
  assert.equal(payment.status, 'Pending Verification');
  assert.equal(payment.amount, extracted.amount);
  assert.equal(payment.receiptReference, extracted.receiptReference);
});
