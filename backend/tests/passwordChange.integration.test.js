import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import PasswordResetToken from '../src/models/PasswordResetToken.js';
import PasswordResetRequest from '../src/models/PasswordResetRequest.js';
import AuditLog from '../src/models/AuditLog.js';

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('password changes preserve newer recovery decisions in isolated MongoDB transactions', {
  skip: !process.env.MONGODB_TEST_URI && 'MONGODB_TEST_URI unavailable; real transaction/race behavior unverified',
  timeout: 120000
}, async t => {
  const dbName = `password_change_test_${crypto.randomBytes(8).toString('hex')}`;
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  let server;
  try {
    // Never load .env or use MONGODB_URI. All test writes are confined to a new DB.
    await mongoose.connect(process.env.MONGODB_TEST_URI, {
      dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000
    });
    assert.equal(mongoose.connection.name, dbName);
    for (const model of [User, PasswordResetToken, PasswordResetRequest, AuditLog]) await model.createCollection();
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const oldPassword = 'OriginalPassword1', nextPassword = 'ChangedPassword2', recoveryPassword = 'RecoveryPassword3';
    let serial = 0;
    const cookie = (user, version = 0) => `seusl_session=${jwt.sign({ role: user.role, ver: version }, process.env.JWT_SECRET, {
      subject: String(user._id), issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web', expiresIn: '5m'
    })}`;
    async function account(role = 'student') {
      serial += 1;
      return User.create({
        fullName: `Isolated Password Change ${serial}`, registrationNumber: `TEST/PASSWORD/${serial}`,
        email: `password-change-${serial}@example.test`, phone: '+94770000000', address: 'Temporary fixture',
        gender: 'Female', hostelType: role === 'admin' ? undefined : 'female',
        role, status: 'Approved', isActive: true, passwordHash: await bcrypt.hash(oldPassword, 4)
      });
    }
    async function request(path, { method = 'GET', body, sessionCookie } = {}) {
      const response = await fetch(base + path, {
        method, headers: { 'Content-Type': 'application/json', ...(sessionCookie ? { cookie: sessionCookie } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      return { status: response.status, body: await response.json(), setCookie: response.headers.get('set-cookie') };
    }
    const change = (user, newPassword = nextPassword, currentPassword = oldPassword) => request('/auth/change-password', {
      method: 'POST', sessionCookie: cookie(user), body: { currentPassword, newPassword }
    });
    const credentials = user => User.findById(user._id).select('+passwordHash +tokenVersion').lean();
    async function token(user) {
      const raw = crypto.randomBytes(32).toString('base64url');
      const document = await PasswordResetToken.create({ user: user._id, tokenHash: crypto.createHash('sha256').update(raw).digest('hex'), expiresAt: new Date(Date.now() + 600000) });
      return { raw, document };
    }
    function pauseChanges(child, user, expected = 1) {
      const reached = deferred(), release = deferred();
      const original = User.updateOne;
      let arrivals = 0;
      child.mock.method(User, 'updateOne', async function (...args) {
        if (String(args[0]._id) === String(user._id) && args[0].passwordHash !== undefined) {
          arrivals += 1;
          if (arrivals === expected) reached.resolve();
          await release.promise;
        }
        return original.apply(this, args);
      });
      return { reached: reached.promise, release: release.resolve };
    }
    async function awaitPause(gate, requests) {
      await Promise.race([gate.reached, ...requests.map(pending => pending.then(() => {
        throw new Error('Password change completed before reaching the expected conditional update');
      }))]);
    }

    await t.test('successful changes invalidate old sessions and revoke reset authorizations', async () => {
      const user = await account();
      await token(user);
      const response = await change(user);
      assert.equal(response.status, 200);
      assert.equal(response.body.success, true);
      const saved = await credentials(user);
      assert.equal(saved.tokenVersion, 1);
      assert.equal(bcrypt.getRounds(saved.passwordHash), 12);
      assert.equal(await bcrypt.compare(nextPassword, saved.passwordHash), true);
      assert.equal(await bcrypt.compare(oldPassword, saved.passwordHash), false);
      assert.equal(await PasswordResetToken.countDocuments({ user: user._id }), 0);
      assert.equal((await request('/auth/me', { sessionCookie: cookie(user) })).status, 401);
      assert.equal((await request('/auth/me', { sessionCookie: cookie(user, 1) })).status, 200);
      assert.match(response.setCookie, /seusl_session=;/);
    });

    await t.test('incorrect current passwords leave credentials and tokens unchanged', async () => {
      const user = await account();
      await token(user);
      const before = await credentials(user);
      assert.equal((await change(user, nextPassword, 'IncorrectPassword9')).status, 400);
      assert.deepEqual(await credentials(user), before);
      assert.equal(await PasswordResetToken.countDocuments({ user: user._id }), 1);
    });

    await t.test('competing changes commit exactly one password/version update', async child => {
      const user = await account();
      const gate = pauseChanges(child, user, 2);
      const first = change(user), second = change(user, 'CompetingPassword4');
      try { await awaitPause(gate, [first, second]); } finally { gate.release(); }
      const outcomes = await Promise.all([first, second]);
      assert.deepEqual(outcomes.map(item => item.status).sort(), [200, 409]);
      const saved = await credentials(user);
      assert.equal(saved.tokenVersion, 1);
      assert.equal(await bcrypt.compare(outcomes[0].status === 200 ? nextPassword : 'CompetingPassword4', saved.passwordHash), true);
      assert.equal(outcomes.find(item => item.status === 409).setCookie, null);
    });

    await t.test('a newer Admin-approved student recovery wins over a paused password change', async child => {
      const user = await account(), admin = await account('admin');
      const reset = await PasswordResetRequest.create({ user: user._id, role: 'student', pendingPasswordHash: await bcrypt.hash(recoveryPassword, 4) });
      const gate = pauseChanges(child, user);
      const inFlight = change(user);
      let response, newerToken;
      try {
        await awaitPause(gate, [inFlight]);
        response = await request(`/admin/password-reset-requests/${reset._id}`, {
          method: 'PATCH', sessionCookie: cookie(admin), body: {
            decision: 'Approved', verificationNote: 'Verified isolated fixture identity.', expectedUpdatedAt: reset.updatedAt.toISOString()
          }
        });
        newerToken = await token(user);
      } finally { gate.release(); }
      const stale = await inFlight;
      assert.equal(response.status, 200);
      assert.equal(stale.status, 409);
      assert.equal(stale.setCookie, null);
      const saved = await credentials(user);
      assert.equal(saved.tokenVersion, 1);
      assert.equal(await bcrypt.compare(recoveryPassword, saved.passwordHash), true);
      assert.equal(await bcrypt.compare(nextPassword, saved.passwordHash), false);
      assert.ok(await PasswordResetToken.exists({ _id: newerToken.document._id }));
      assert.equal((await PasswordResetRequest.findById(reset._id)).status, 'Approved');
    });

    await t.test('administrator key-based recovery also survives a paused password change', async child => {
      const admin = await account('admin');
      const authorization = await token(admin);
      const gate = pauseChanges(child, admin);
      const inFlight = change(admin);
      let response, newerToken;
      try {
        await awaitPause(gate, [inFlight]);
        response = await request('/auth/reset-password', {
          method: 'POST', body: { resetAuthorization: authorization.raw, newPassword: recoveryPassword }
        });
        newerToken = await token(admin);
      } finally { gate.release(); }
      assert.equal(response.status, 200);
      assert.equal((await inFlight).status, 409);
      const saved = await credentials(admin);
      assert.equal(saved.tokenVersion, 1);
      assert.equal(await bcrypt.compare(recoveryPassword, saved.passwordHash), true);
      assert.ok(await PasswordResetToken.exists({ _id: newerToken.document._id }));
    });

    await t.test('revocation failure rolls back the password and version in real MongoDB', async child => {
      const user = await account();
      const authorization = await token(user);
      const before = await credentials(user);
      const original = PasswordResetToken.deleteMany;
      child.mock.method(PasswordResetToken, 'deleteMany', function (...args) {
        if (String(args[0].user) === String(user._id)) throw new Error('Injected revocation failure');
        return original.apply(this, args);
      });
      child.mock.method(console, 'error', () => {});
      const response = await change(user);
      assert.equal(response.status, 500);
      assert.equal(response.setCookie, null);
      assert.deepEqual(await credentials(user), before);
      assert.ok(await PasswordResetToken.exists({ _id: authorization.document._id }));
      assert.equal((await request('/auth/me', { sessionCookie: cookie(user) })).status, 200);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName && /^password_change_test_[a-f0-9]{16}$/.test(dbName)) await mongoose.connection.db.dropDatabase();
    } finally {
      await mongoose.disconnect();
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  }
});
