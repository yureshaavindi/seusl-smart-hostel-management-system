import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import PasswordResetRequest from '../src/models/PasswordResetRequest.js';
import PasswordResetToken from '../src/models/PasswordResetToken.js';
import PortalNotification from '../src/models/PortalNotification.js';
import AuditLog from '../src/models/AuditLog.js';

test('latest pending password requires current Admin review and replaces only the correct account password', {
  skip: !process.env.MONGODB_TEST_URI,
  timeout: 120000
}, async () => {
  // Always override the URI database: never operate on existing application records.
  const dbName = `reset_test_${crypto.randomBytes(8).toString('hex')}`;
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  let server;
  try {
    await mongoose.connect(process.env.MONGODB_TEST_URI, {
      dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000
    });
    assert.equal(mongoose.connection.name, dbName);
    for (const model of [User, PasswordResetRequest, PasswordResetToken, PortalNotification, AuditLog]) {
      await model.createCollection();
    }
    await User.createIndexes();
    await PasswordResetRequest.createIndexes();
    await PasswordResetToken.createIndexes();
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function request(path, { body, cookie, method = 'POST' } = {}) {
      const response = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
    }
    const password = () => crypto.randomBytes(24).toString('base64url');
    const adminPassword = password(), oldPassword = password(), firstPassword = password(), latestPassword = password();
    const common = { fullName: 'Isolated Reset Test', phone: '+94770000000', address: 'Temporary test account', status: 'Approved', isActive: true };
    const admin = await User.create({ ...common, role: 'admin', registrationNumber: 'TEST/ADMIN', email: 'admin@example.test', passwordHash: await bcrypt.hash(adminPassword, 12) });
    const student = await User.create({ ...common, role: 'student', gender: 'Female', hostelType: 'female', registrationNumber: 'SEU/TEST/26/001', email: 'student@example.test', passwordHash: await bcrypt.hash(oldPassword, 12) });
    const adminBefore = await User.findById(admin._id).select('+passwordHash +tokenVersion').lean();
    const login = (value, role = 'student', registrationNumber = student.registrationNumber) => request('/auth/login', { body: { role, registrationNumber, password: value } });
    const submit = value => request('/auth/password-reset-requests', { body: {
      role: 'student', registrationNumber: `  ${student.registrationNumber.toLowerCase()}  `, newPassword: value, confirmPassword: value
    } });
    const list = cookie => request('/admin/password-reset-requests', { cookie, method: 'GET' });
    const adminLogin = await login(adminPassword, 'admin', admin.registrationNumber);
    assert.equal(adminLogin.status, 200);
    const originalLogin = await login(oldPassword);
    assert.equal(originalLogin.status, 200);
    const simultaneous = await Promise.all([submit(firstPassword), submit(firstPassword)]);
    assert.ok(simultaneous.every(result => result.status === 202));
    assert.equal(await PortalNotification.countDocuments({ kind: 'password-reset-request' }), 1, 'simultaneous submissions keep one pending request and notification');
    const stale = (await list(adminLogin.cookie)).data.requests[0];
    assert.equal(stale.user._id, student.id);
    assert.equal('pendingPasswordHash' in stale, false);
    assert.equal((await submit(latestPassword)).status, 202);
    const current = (await list(adminLogin.cookie)).data.requests[0];
    assert.equal(current._id, stale._id, 'keep the existing request record');
    assert.ok(new Date(current.updatedAt) > new Date(stale.updatedAt));
    assert.equal(await PasswordResetRequest.countDocuments({ user: student._id }), 1);
    const pending = await PasswordResetRequest.findById(current._id).select('+pendingPasswordHash');
    assert.equal(await bcrypt.compare(latestPassword, pending.pendingPasswordHash), true);
    assert.equal(await bcrypt.compare(firstPassword, pending.pendingPasswordHash), false);
    const review = (item, decision = 'Approved', cookie = adminLogin.cookie, extra = {}) => request(`/admin/password-reset-requests/${item._id}`, {
      method: 'PATCH', cookie, body: { decision, verificationNote: 'Verified test identity in person.', expectedUpdatedAt: item.updatedAt, ...extra }
    });
    assert.equal((await review(current, 'Approved', null)).status, 401);
    assert.equal((await review(current, 'Approved', originalLogin.cookie)).status, 403);
    assert.equal((await review(current, 'Approved', adminLogin.cookie, { expectedUpdatedAt: undefined })).status, 400);
    assert.equal((await review(current, 'Approved', adminLogin.cookie, { verificationNote: '' })).status, 400);
    assert.equal((await review(stale)).status, 409, 'outdated approval must not activate a password');
    assert.equal((await review(stale, 'Rejected')).status, 409);
    assert.equal((await login(oldPassword)).status, 200, 'password remains unchanged before valid approval');
    assert.equal((await login(latestPassword)).status, 401);
    // Approval must still revoke pre-existing recovery authorizations.
    await PasswordResetToken.create({
      user: student._id, tokenHash: crypto.randomBytes(32).toString('hex'),
      consumedAt: null, expiresAt: new Date(Date.now() + 600000)
    });
    assert.equal((await review(current)).status, 200);
    assert.equal(await PasswordResetToken.countDocuments({ user: student._id }), 0);
    assert.equal((await login(latestPassword)).status, 200);
    assert.equal((await login(oldPassword)).status, 401);
    assert.equal((await login(firstPassword)).status, 401);
    assert.equal((await request('/auth/me', { method: 'GET', cookie: originalLogin.cookie })).status, 401, 'old sessions are invalidated');
    assert.equal((await review(current)).status, 409, 'review cannot be repeated');
    const approved = await PasswordResetRequest.findById(current._id).select('+pendingPasswordHash');
    assert.equal(approved.status, 'Approved');
    assert.equal(approved.pendingPasswordHash, undefined);

    assert.equal((await submit(firstPassword)).status, 202);
    const rejected = (await list(adminLogin.cookie)).data.requests[0];
    const beforeRejection = await User.findById(student._id).select('+passwordHash +tokenVersion').lean();
    assert.equal((await review(rejected, 'Rejected')).status, 200);
    const afterRejection = await User.findById(student._id).select('+passwordHash +tokenVersion').lean();
    assert.equal(beforeRejection.passwordHash === afterRejection.passwordHash, true);
    assert.equal(beforeRejection.tokenVersion, afterRejection.tokenVersion);
    assert.equal((await login(latestPassword)).status, 200);
    assert.equal((await login(firstPassword)).status, 401);

    // A single subsequent request also works and does not alter prior history.
    assert.equal((await submit(firstPassword)).status, 202);
    const single = (await list(adminLogin.cookie)).data.requests[0];
    assert.equal((await review(single)).status, 200);
    assert.equal((await login(firstPassword)).status, 200);
    assert.equal((await login(latestPassword)).status, 401);
    assert.equal(await PasswordResetRequest.countDocuments({ user: student._id }), 3);
    const adminAfter = await User.findById(admin._id).select('+passwordHash +tokenVersion').lean();
    assert.equal(adminBefore.passwordHash === adminAfter.passwordHash, true, 'unrelated account password is preserved');
    assert.equal(adminBefore.tokenVersion, adminAfter.tokenVersion);
    assert.equal(await User.countDocuments(), 2);
    assert.equal(await AuditLog.countDocuments({ action: 'password-reset-request-approved' }), 2);
    assert.equal(await AuditLog.countDocuments({ action: 'password-reset-request-rejected' }), 1);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName && /^reset_test_[a-f0-9]{16}$/.test(dbName)) {
        await mongoose.connection.db.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  }
});
