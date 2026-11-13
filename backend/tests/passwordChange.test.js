import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import authRoutes from '../src/routes/auth.js';
import User from '../src/models/User.js';
import PasswordResetToken from '../src/models/PasswordResetToken.js';

const handler = authRoutes.stack.find(layer => layer.route?.path === '/change-password').route.stack.at(-1).handle;
const id = '000000000000000000000001';
const oldPassword = 'OriginalPassword1';
const newPassword = 'UpdatedPassword2';
const realHash = bcrypt.hash;

async function fixture(t, { version = 0, fastHash = true } = {}) {
  const state = { user: { _id: id, passwordHash: await realHash(oldPassword, 4), tokenVersion: version, status: 'Approved', isActive: true, isRemoved: false }, tokens: ['existing-token'] };
  if (version === undefined) delete state.user.tokenVersion;
  const writes = [], deletions = [], sessions = [], rounds = [];
  if (fastHash) t.mock.method(bcrypt, 'hash', async (value, cost) => { rounds.push(cost); return realHash(value, 4); });
  t.mock.method(User, 'findById', () => ({ select() { return this; }, lean: async () => ({ ...state.user }) }));
  t.mock.method(mongoose, 'startSession', async () => {
    const session = {
      before: null, ended: false,
      async withTransaction(callback) {
        try { await callback(); }
        catch (error) {
          if (this.before) { state.user = this.before.user; state.tokens = this.before.tokens; }
          throw error;
        }
      },
      async endSession() { this.ended = true; }
    };
    sessions.push(session);
    return session;
  });
  const conditionalWrite = async (filter, update, { session }) => {
    writes.push({ filter, update, session });
    const user = state.user;
    const versionMatches = typeof filter.tokenVersion === 'object'
      ? user.tokenVersion === undefined && filter.tokenVersion.$exists === false
      : user.tokenVersion === filter.tokenVersion;
    if (user._id !== filter._id || user.passwordHash !== filter.passwordHash || !versionMatches ||
        user.status !== filter.status || user.isActive !== filter.isActive || user.isRemoved === filter.isRemoved.$ne) return { modifiedCount: 0 };
    session.before = structuredClone(state);
    state.user = { ...user, ...update.$set, tokenVersion: (user.tokenVersion ?? 0) + update.$inc.tokenVersion };
    return { modifiedCount: 1 };
  };
  t.mock.method(User, 'updateOne', conditionalWrite);
  t.mock.method(PasswordResetToken, 'deleteMany', async (filter, options) => {
    deletions.push({ filter, session: options.session }); state.tokens = [];
  });
  async function change({ currentPassword = oldPassword, password = newPassword, authenticatedVersion = version ?? 0 } = {}) {
    const result = { status: 200, cookiesCleared: 0 };
    const res = { status(value) { result.status = value; return this; }, json(value) { result.body = value; return this; }, clearCookie() { result.cookiesCleared += 1; } };
    await handler({ user: { _id: id, tokenVersion: authenticatedVersion }, body: { currentPassword, newPassword: password } }, res, error => { result.error = error; });
    return result;
  }
  return { state, writes, deletions, sessions, rounds, change, conditionalWrite };
}

test('successful password change retains bcrypt cost 12 and atomically revokes tokens', async t => {
  const f = await fixture(t, { fastHash: false });
  const response = await f.change();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { success: true, message: 'Password changed. Sign in again with your new password.' });
  assert.equal(bcrypt.getRounds(f.state.user.passwordHash), 12);
  assert.equal(await bcrypt.compare(newPassword, f.state.user.passwordHash), true);
  assert.equal(await bcrypt.compare(oldPassword, f.state.user.passwordHash), false);
  assert.equal(f.state.user.tokenVersion, 1);
  assert.deepEqual(f.state.tokens, []);
  assert.equal(f.writes[0].session, f.deletions[0].session);
  assert.equal(f.writes[0].filter.passwordHash.length > 0, true);
  assert.equal(f.writes[0].filter.tokenVersion, 0);
  assert.equal(response.cookiesCleared, 1);
  assert.equal(f.sessions[0].ended, true);
});

for (const [label, password] of [
  ['ASCII', 'Aa1' + 'a'.repeat(69)],
  ['Unicode', 'Aa1' + '😀'.repeat(17) + 'a']
]) {
  test(`72-byte ${label} password change hashes the complete value and revokes the session`, async t => {
    const f = await fixture(t);
    assert.equal(Buffer.byteLength(password, 'utf8'), 72);
    const response = await f.change({ password });
    assert.equal(response.status, 200);
    assert.equal(await bcrypt.compare(password, f.state.user.passwordHash), true);
    assert.equal(await bcrypt.compare(password.slice(0, -1), f.state.user.passwordHash), false);
    assert.deepEqual(f.rounds, [12]);
    assert.equal(f.state.user.tokenVersion, 1);
    assert.deepEqual(f.state.tokens, []);
    assert.equal(response.cookiesCleared, 1);
  });
}

test('legacy over-limit current passwords can still authenticate a change to a compliant password', async t => {
  const f = await fixture(t);
  const currentPassword = 'Aa1' + 'é'.repeat(35);
  assert.equal(Buffer.byteLength(currentPassword, 'utf8'), 73);
  f.state.user.passwordHash = await realHash(currentPassword, 4);
  assert.equal((await f.change({ currentPassword })).status, 200);
  assert.equal(await bcrypt.compare(newPassword, f.state.user.passwordHash), true);
  assert.equal(f.state.user.tokenVersion, 1);
});

for (const [label, input] of [['incorrect current password', { currentPassword: 'WrongPassword1' }], ['unchanged password', { password: oldPassword }]]) {
  test(`${label} does not update credentials or revoke tokens`, async t => {
    const f = await fixture(t);
    const before = structuredClone(f.state);
    assert.equal((await f.change(input)).status, 400);
    assert.deepEqual(f.state, before);
    assert.equal(f.writes.length, 0);
    assert.equal(f.deletions.length, 0);
  });
}

test('two competing changes have one winner with a conditional-write stub', async t => {
  const f = await fixture(t);
  const outcomes = await Promise.all([f.change(), f.change({ password: 'CompetingPassword3' })]);
  assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 409]);
  const winner = outcomes.findIndex(result => result.status === 200);
  assert.equal(await bcrypt.compare(winner === 0 ? newPassword : 'CompetingPassword3', f.state.user.passwordHash), true);
  assert.equal(f.state.user.tokenVersion, 1);
  assert.equal(f.deletions.length, 1);
  assert.equal(outcomes.find(result => result.status === 409).cookiesCleared, 0);
});

for (const [label, update] of [
  ['password hash', { passwordHash: 'a-newer-recovery-hash' }],
  ['token version', { tokenVersion: 1 }],
  ['approval status', { status: 'Suspended' }],
  ['active status', { isActive: false }],
  ['removal status', { isRemoved: true }]
]) {
  test(`changed ${label} rejects a stale write with 409 and preserves newer tokens`, async t => {
    const f = await fixture(t);
    t.mock.method(User, 'updateOne', async (...args) => {
      Object.assign(f.state.user, update);
      f.state.tokens = ['newer-recovery-token'];
      return f.conditionalWrite(...args);
    });
    const response = await f.change();
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'PASSWORD_CHANGE_CONFLICT');
    assert.equal(response.cookiesCleared, 0);
    for (const [key, value] of Object.entries(update)) assert.equal(f.state.user[key], value);
    assert.deepEqual(f.state.tokens, ['newer-recovery-token']);
    assert.equal(f.deletions.length, 0);
  });
}

test('a session revoked before the credential read cannot change the newer password', async t => {
  const f = await fixture(t, { version: 2 });
  const before = structuredClone(f.state);
  assert.equal((await f.change({ authenticatedVersion: 1 })).status, 409);
  assert.deepEqual(f.state, before);
  assert.equal(f.writes.length, 0);
});

test('legacy accounts with no persisted tokenVersion use an exact missing-field condition', async t => {
  const f = await fixture(t);
  delete f.state.user.tokenVersion;
  assert.equal((await f.change()).status, 200);
  assert.deepEqual(f.writes[0].filter.tokenVersion, { $exists: false });
  assert.equal(f.state.user.tokenVersion, 1);
});

test('failed token revocation rolls back the password and version with the transaction stub', async t => {
  const f = await fixture(t);
  const before = structuredClone(f.state);
  const failure = new Error('Injected token revocation failure');
  t.mock.method(PasswordResetToken, 'deleteMany', async () => { throw failure; });
  const response = await f.change();
  assert.equal(response.error, failure);
  assert.equal(response.body, undefined);
  assert.equal(response.cookiesCleared, 0);
  assert.deepEqual(f.state, before);
  assert.equal(f.sessions[0].ended, true);
});

test('a transaction retry reuses the original guard and cannot overwrite recovery', async t => {
  const f = await fixture(t);
  const recoveryHash = await realHash('RecoveryPassword4', 4);
  t.mock.method(mongoose, 'startSession', async () => ({
    async withTransaction(callback) {
      const before = structuredClone(f.state);
      this.before = null;
      await callback(); // Simulate an aborted first attempt, then recovery commits.
      f.state.user = { ...before.user, passwordHash: recoveryHash, tokenVersion: 1 };
      f.state.tokens = ['new-recovery-token'];
      this.before = null;
      await callback();
    },
    async endSession() {}
  }));
  const response = await f.change();
  assert.equal(response.status, 409);
  assert.equal(f.state.user.passwordHash, recoveryHash);
  assert.equal(f.state.user.tokenVersion, 1);
  assert.deepEqual(f.state.tokens, ['new-recovery-token']);
  assert.equal(f.deletions.length, 1, 'only the simulated aborted attempt reached token deletion');
  assert.equal(f.writes.length, 2);
  assert.deepEqual(f.writes[0].filter, f.writes[1].filter);
});
