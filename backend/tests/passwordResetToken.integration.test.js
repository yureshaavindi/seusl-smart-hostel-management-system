import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import PasswordResetToken from '../src/models/PasswordResetToken.js';

const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const authorization = () => crypto.randomBytes(32).toString('base64url');

test('password reset token indexes and recovery work in an isolated database', {
  skip: !process.env.MONGODB_TEST_URI && 'MONGODB_TEST_URI unavailable; database behavior unverified',
  timeout: 120000
}, async t => {
  const dbName = `reset_token_test_${crypto.randomBytes(8).toString('hex')}`;
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = authorization();
  let server;
  try {
    // Never load .env or fall back to the application database. All writes and
    // index creation below belong to this newly generated test database only.
    await mongoose.connect(process.env.MONGODB_TEST_URI, {
      dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000
    });
    assert.equal(mongoose.connection.name, dbName);
    await User.createCollection();
    await PasswordResetToken.createCollection();
    await User.createIndexes();
    await PasswordResetToken.createIndexes();

    await t.test('creates actual unique, TTL and lookup indexes; enforces missing/null uniqueness', async () => {
      const indexes = await PasswordResetToken.collection.indexes();
      const active = indexes.find(index => index.key.user === 1 && index.key.purpose === 1);
      assert.equal(active.unique, true);
      assert.deepEqual(active.partialFilterExpression, { consumedAt: null });
      assert.equal(indexes.find(index => index.key.tokenHash === 1).unique, true);
      assert.equal(indexes.find(index => index.key.expiresAt === 1).expireAfterSeconds, 0);
      assert.ok(indexes.some(index => index.key.user === 1 && index.key.consumedAt === 1));
      const user = new mongoose.Types.ObjectId();
      const fields = { user, purpose: 'admin-key', expiresAt: new Date(Date.now() + 600000) };
      const first = await PasswordResetToken.create({ ...fields, tokenHash: hash(authorization()) });
      await assert.rejects(PasswordResetToken.create({ ...fields, consumedAt: null, tokenHash: hash(authorization()) }), { code: 11000 });
      await PasswordResetToken.updateOne({ _id: first._id }, { $set: { consumedAt: new Date() } });
      const explicitNull = await PasswordResetToken.create({ ...fields, consumedAt: null, tokenHash: hash(authorization()) });
      await assert.rejects(PasswordResetToken.create({ ...fields, tokenHash: hash(authorization()) }), { code: 11000 });
      await PasswordResetToken.create({ ...fields, consumedAt: new Date(), tokenHash: hash(authorization()) });
      const stored = await PasswordResetToken.findById(explicitNull._id).select('+tokenHash');
      assert.equal(stored.toJSON().tokenHash, undefined);
      assert.equal((await PasswordResetToken.findById(explicitNull._id).lean()).tokenHash, undefined);
      await assert.rejects(PasswordResetToken.create({ ...fields, user: new mongoose.Types.ObjectId(), tokenHash: stored.tokenHash }), { code: 11000 });
      await PasswordResetToken.deleteMany({ user });
    });

    await t.test('duplicate legacy records prevent index builds, including expired unconsumed records', async () => {
      // No TTL index on this fixture collection: expiry must not race the test.
      const collection = mongoose.connection.db.collection('legacy_token_index_fixtures');
      const [keys, options] = PasswordResetToken.schema.indexes().find(([key]) => key.user === 1 && key.purpose === 1);
      for (const expired of [false, true]) {
        const fields = {
          user: new mongoose.Types.ObjectId(), purpose: 'admin-key',
          expiresAt: new Date(Date.now() + (expired ? -600000 : 600000))
        };
        await collection.insertMany([
          { ...fields, tokenHash: hash(authorization()) },
          { ...fields, consumedAt: null, tokenHash: hash(authorization()) }
        ]);
        await assert.rejects(collection.createIndex(keys, options), { code: 11000 });
        await collection.deleteMany({});
      }
      const fields = { user: new mongoose.Types.ObjectId(), purpose: 'admin-key' };
      await collection.insertMany([
        { ...fields }, { ...fields, consumedAt: new Date() }, { ...fields, consumedAt: new Date() }
      ]);
      await collection.createIndex(keys, options);
      assert.equal(await collection.countDocuments(), 3, 'index creation preserves nonconflicting legacy documents');
    });

    await t.test('replaces missing/null/expired tokens and rejects expired, consumed and replayed authorizations', async () => {
      server = createApp().listen(0, '127.0.0.1');
      await new Promise(resolve => server.once('listening', resolve));
      const base = `http://127.0.0.1:${server.address().port}/api/auth`;
      async function request(path, body, cookie) {
        const response = await fetch(base + path, {
          method: body ? 'POST' : 'GET',
          headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
          body: body ? JSON.stringify(body) : undefined
        });
        return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
      }
      const oldPassword = authorization(), newPassword = authorization(), recoveryKey = authorization();
      const admin = await User.create({
        fullName: 'Isolated Admin Recovery', role: 'admin', registrationNumber: 'TEST/TOKEN/ADMIN',
        email: 'token-admin@example.test', phone: '+94770000000', address: 'Test fixture',
        status: 'Approved', isActive: true,
        passwordHash: await bcrypt.hash(oldPassword, 12),
        adminRecoveryKeyHash: await bcrypt.hash(recoveryKey, 12)
      });
      const issue = () => request('/admin-recovery/verify', { registrationNumber: admin.registrationNumber, recoveryKey });
      const reset = value => request('/reset-password', { resetAuthorization: value, newPassword });
      const login = password => request('/login', { role: 'admin', registrationNumber: admin.registrationNumber, password });
      const originalLogin = await login(oldPassword);
      assert.equal(originalLogin.status, 200);

      // Issuance must replace either representation, even before TTL cleanup.
      let latest;
      for (const legacy of [{}, { consumedAt: null }, { consumedAt: null, expiresAt: new Date(Date.now() - 600000) }]) {
        await PasswordResetToken.deleteMany({ user: admin._id });
        const previous = authorization();
        await PasswordResetToken.create({ user: admin._id, tokenHash: hash(previous), expiresAt: new Date(Date.now() + 600000), ...legacy });
        latest = await issue();
        assert.equal(latest.status, 200);
        assert.equal(await PasswordResetToken.countDocuments({ user: admin._id, consumedAt: null }), 1);
        assert.equal(await PasswordResetToken.countDocuments({ tokenHash: hash(previous) }), 0);
        assert.equal((await reset(previous)).status, 400);
      }
      const replaced = latest.data.resetAuthorization;
      latest = await issue();
      assert.equal(latest.status, 200);
      assert.equal((await reset(replaced)).status, 400);
      // Explicit null must be consumable, not just replaceable.
      await PasswordResetToken.updateOne({ user: admin._id }, { $set: { consumedAt: null } });
      assert.equal((await reset(latest.data.resetAuthorization)).status, 200);
      assert.equal((await reset(latest.data.resetAuthorization)).status, 400);
      assert.equal((await login(oldPassword)).status, 401);
      assert.equal((await login(newPassword)).status, 200);
      assert.equal((await request('/me', undefined, originalLogin.cookie)).status, 401);

      for (const state of [{ expiresAt: new Date(Date.now() - 600000) }, { consumedAt: new Date() }]) {
        const invalid = authorization();
        await PasswordResetToken.create({ user: admin._id, tokenHash: hash(invalid), expiresAt: new Date(Date.now() + 600000), ...state });
        assert.equal((await reset(invalid)).status, 400);
        await PasswordResetToken.deleteMany({ user: admin._id });
      }
      const before = await User.findById(admin._id).select('+passwordHash +tokenVersion').lean();
      assert.equal(await bcrypt.compare(newPassword, before.passwordHash), true);
      // Only one competing reset can commit a password/session change.
      const concurrent = await issue();
      assert.equal(concurrent.status, 200);
      const outcomes = await Promise.all([reset(concurrent.data.resetAuthorization), reset(concurrent.data.resetAuthorization)]);
      assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 400]);
      const after = await User.findById(admin._id).select('+tokenVersion').lean();
      assert.equal(after.tokenVersion, before.tokenVersion + 1);
      assert.equal(await PasswordResetToken.countDocuments({ user: admin._id }), 0);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName && /^reset_token_test_[a-f0-9]{16}$/.test(dbName)) {
        await mongoose.connection.db.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  }
});
