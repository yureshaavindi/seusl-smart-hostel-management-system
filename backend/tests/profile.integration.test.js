import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import Request from '../src/models/RegistrationNumberChangeRequest.js';
import Notification from '../src/models/PortalNotification.js';
import AuditLog from '../src/models/AuditLog.js';
import Obligation from '../src/models/AnnualFeeObligation.js';
import PasswordResetToken from '../src/models/PasswordResetToken.js';
import WardenRoom from '../src/models/WardenRoom.js';

test('profile updates and registration number changes preserve identity in isolated MongoDB transactions', {
  skip: !process.env.MONGODB_TEST_URI && 'MONGODB_TEST_URI unavailable; real MongoDB transaction/concurrency behavior unverified'
}, async t => {
  const uri = process.env.MONGODB_TEST_URI;
  assert.notEqual(uri, process.env.MONGODB_URI, 'The test URI must be separate from application database configuration.');
  const database = `profile_test_${randomBytes(8).toString('hex')}`;
  const originalSecret = process.env.JWT_SECRET;
  const secret = randomBytes(48).toString('hex'); process.env.JWT_SECRET = secret;
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === database && /^profile_test_[a-f0-9]{16}$/.test(database)) await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
    if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret;
  });
  await mongoose.connect(uri, { dbName: database, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000 });
  assert.equal(mongoose.connection.name, database);
  for (const model of [User, Request, Notification, AuditLog, Obligation, PasswordResetToken, WardenRoom]) { await model.createCollection(); await model.createIndexes(); }
  const password = 'ProfilePassword1';
  const base = { fullName: 'Isolated Profile Test', passwordHash: await bcrypt.hash(password, 4), phone: '+94770000000', address: 'Synthetic test address', status: 'Approved', isActive: true };
  const student = await User.create({ ...base, role: 'student', gender: 'Female', hostelType: 'female', registrationNumber: 'SEU/IS/21/ICT/001', email: 'profile-student@gmail.com' });
  const second = await User.create({ ...base, role: 'student', gender: 'Female', hostelType: 'female', registrationNumber: 'SEU/IS/21/ICT/010', email: 'profile-second@gmail.com' });
  const warden = await User.create({ ...base, role: 'warden', gender: 'Female', hostelType: 'female', assignedVilla: 'Villa 1', registrationNumber: 'SW/F/V1/01', email: 'profile-warden@example.test' });
  const admin = await User.create({ ...base, role: 'admin', registrationNumber: 'ADMIN/PROFILE', email: 'profile-admin@example.test' });
  const tokens = new Map([student, second, warden, admin].map(user => [String(user._id), jwt.sign({ sub: String(user._id), role: user.role, ver: 0 }, secret, { issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web' })]));
  server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}/api`;
  async function call(user, path, method = 'GET', body) {
    const response = await fetch(origin + path, { method, headers: { Cookie: `seusl_session=${tokens.get(String(user._id))}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') };
  }
  const draft = (await call(student, '/profile')).body.profile;
  const edited = await call(student, '/profile', 'PATCH', { fullName: 'Updated Student', email: 'updated-student@gmail.com', phone: base.phone, address: base.address, expectedUpdatedAt: draft.updatedAt });
  assert.equal(edited.status, 200); assert.equal(edited.body.profile.passwordHash, undefined);
  assert.equal((await call(student, '/profile', 'PATCH', { fullName: 'Intrusion', email: 'bad@gmail.com', phone: base.phone, address: base.address, expectedUpdatedAt: draft.updatedAt, _id: String(second._id) })).status, 400);
  assert.equal((await call(student, '/admin/registration-number-requests')).status, 403);
  assert.equal((await call(warden, '/profile/registration-number', 'PATCH', { registrationNumber: 'SW/F/V1/02', currentPassword: password })).status, 403);
  const allocation = new mongoose.Types.ObjectId();
  await Obligation.create({ student: student._id, registrationNumber: student.registrationNumber, academicYear: '2026/2027', allocation, hostelType: 'female', villa: 'Villa 1', roomId: 'V1-F1-R001', roomType: 'Quad', annualRoomFee: 2000, standardCapacity: 4, annualStudentFee: 500 });
  // Reference preservation: existing records are untouched, including immutable
  // historical demo snapshots. No live database is used for these fixtures.
  const preserved = [];
  for (const name of ['allocations', 'feepayments', 'maintenancecomplaints', 'demofeetransactions']) {
    const collection = mongoose.connection.db.collection(name);
    await collection.insertOne({ _id: new mongoose.Types.ObjectId(), student: student._id, registrationNumber: student.registrationNumber, marker: 'existing history' });
    preserved.push([collection, await collection.find({}).toArray()]);
  }
  const submit = (user, requestedRegistrationNumber) => call(user, '/profile/registration-number-requests', 'POST', { requestedRegistrationNumber, reason: 'Correct a synthetic registration typo.' });
  const competing = await Promise.all([submit(student, 'SEU/IS/21/ICT/002'), submit(student, 'SEU/IS/21/ICT/003')]);
  assert.deepEqual(competing.map(item => item.status).sort(), [201, 409]);
  const pending = await Request.findOne({ user: student._id, status: 'Pending' }).lean();
  assert.equal((await User.findById(student._id)).registrationNumber, student.registrationNumber);
  const reviews = await Promise.all(['Approved', 'Rejected'].map(decision => call(admin, `/admin/registration-number-requests/${pending._id}`, 'PATCH', { decision, expectedUpdatedAt: pending.updatedAt.toISOString() })));
  assert.deepEqual(reviews.map(item => item.status).sort(), [200, 409]);
  const reviewed = await Request.findById(pending._id).lean();
  const actual = await User.findById(student._id);
  assert.equal(String(actual._id), String(student._id));
  assert.equal(actual.registrationNumber, reviewed.status === 'Approved' ? pending.requestedRegistrationNumber : student.registrationNumber);
  assert.equal((await Obligation.findOne({ student: student._id })).registrationNumber, actual.registrationNumber);
  for (const [collection, previous] of preserved) assert.deepEqual(await collection.find({}).toArray(), previous);
  assert.equal(await AuditLog.countDocuments({ action: { $in: ['registration-number-change-approved', 'registration-number-change-rejected'] } }), 1);
  assert.equal(await Notification.countDocuments({ recipient: student._id, registrationNumberChangeRequest: pending._id }), 1);
  const wardenRequest = await submit(warden, 'SW/F/V1/02'); assert.equal(wardenRequest.status, 201);
  const wardenPending = await Request.findById(wardenRequest.body.request._id);
  const reject = await call(admin, `/admin/registration-number-requests/${wardenPending._id}`, 'PATCH', { decision: 'Rejected', expectedUpdatedAt: wardenPending.updatedAt.toISOString() });
  assert.equal(reject.status, 200); assert.equal((await User.findById(warden._id)).registrationNumber, 'SW/F/V1/01');
  assert.equal((await submit(warden, 'SW/F/V2/01')).status, 400);
  const duplicate = await submit(second, actual.registrationNumber); assert.equal(duplicate.status, 409);
  const secondRequest = await submit(second, 'SEU/IS/21/ICT/020'); assert.equal(secondRequest.status, 201);
  await User.create({ ...base, role: 'student', gender: 'Female', hostelType: 'female', registrationNumber: 'SEU/IS/21/ICT/020', email: 'claimed@gmail.com' });
  const secondPending = await Request.findById(secondRequest.body.request._id);
  assert.equal((await call(admin, `/admin/registration-number-requests/${secondPending._id}`, 'PATCH', { decision: 'Approved', expectedUpdatedAt: secondPending.updatedAt.toISOString() })).status, 409);
  const renamed = await call(admin, '/profile/registration-number', 'PATCH', { registrationNumber: 'ADMIN/NEW', currentPassword: password });
  assert.equal(renamed.status, 200); assert.ok(renamed.cookie?.includes('HttpOnly'));
  assert.equal((await call(admin, '/profile')).status, 401, 'old Admin token is revoked');
  tokens.set(String(admin._id), renamed.cookie.split(';')[0].slice('seusl_session='.length));
  assert.equal((await call(admin, '/profile')).body.profile.registrationNumber, 'ADMIN/NEW');
  // Verify actual transaction rollback, independent of route stubs.
  const rollbackRequest = await submit(warden, 'SW/F/V1/03');
  const before = await User.findById(warden._id).lean();
  const realCreate = AuditLog.create;
  t.mock.method(AuditLog, 'create', async (...args) => {
    if (args[0]?.[0]?.action === 'registration-number-change-approved') throw new Error('Synthetic rollback failure');
    return realCreate.apply(AuditLog, args);
  });
  const saved = await Request.findById(rollbackRequest.body.request._id);
  assert.equal((await call(admin, `/admin/registration-number-requests/${saved._id}`, 'PATCH', { decision: 'Approved', expectedUpdatedAt: saved.updatedAt.toISOString() })).status, 500);
  assert.deepEqual(await User.findById(warden._id).lean(), before);
  assert.equal((await Request.findById(saved._id)).status, 'Pending');
});
