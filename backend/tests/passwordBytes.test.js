import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import authRoutes from '../src/routes/auth.js';
import User from '../src/models/User.js';
import HostelVilla from '../src/models/HostelVilla.js';
import PasswordResetRequest from '../src/models/PasswordResetRequest.js';
import AuditLog from '../src/models/AuditLog.js';

const limitMessage = 'Password must be at most 72 UTF-8 bytes.';
const registration = {
  fullName: 'Password Boundary Test', gender: 'Female', hostelType: 'female',
  phone: '+94770000000', address: 'Synthetic test address', email: 'boundary@gmail.com'
};
const workflows = [
  { name: 'student registration', path: '/register/student', body: password => ({
    ...registration, registrationNumber: 'SEU/IS/21/ICT/001', password, confirmPassword: password,
    preferredVilla: 'Villa 1', preferredRoom: 'V1-F1-R001', rulesAccepted: true
  }) },
  { name: 'warden registration', path: '/register/warden', body: password => ({
    ...registration, registrationNumber: 'SW/F/V1/01', assignedVilla: 'Villa 1', password, confirmPassword: password
  }) },
  ...['student', 'warden', 'admin'].map(role => ({
    name: `${role} password change`, path: '/change-password', role,
    body: newPassword => ({ currentPassword: 'ExistingPassword1', newPassword })
  })),
  ...['student', 'warden'].map(role => ({
    name: `${role} Admin-assisted recovery request`, path: '/password-reset-requests', role,
    body: newPassword => ({ role, registrationNumber: 'SYNTHETIC/ACCOUNT', newPassword, confirmPassword: newPassword })
  })),
  { name: 'Admin authorization reset', path: '/reset-password', role: 'admin',
    body: newPassword => ({ resetAuthorization: 'x'.repeat(43), newPassword }) }
];

function connected(t) {
  const original = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, value: 1 });
  t.after(() => {
    if (original) Object.defineProperty(mongoose.connection, 'readyState', original);
    else delete mongoose.connection.readyState;
  });
}

async function invoke(workflow, body) {
  // Invoke the existing handler after middleware, as in the password-change
  // regression tests. Database boundaries below are stubbed, never connected.
  const handler = authRoutes.stack.find(layer => layer.route?.path === workflow.path).route.stack.at(-1).handle;
  const result = { status: 200 };
  const response = {
    status(status) { result.status = status; return this; },
    json(body) { result.body = body; return this; }
  };
  await handler({ body, user: { _id: '507f1f77bcf86cd799439011', role: workflow.role } }, response,
    error => { result.error = error; });
  return result;
}

const cases = [
  ['ordinary ASCII', 'ValidPass1', 10],
  ['72-byte ASCII', 'Aa1' + 'a'.repeat(69), 72],
  ['73-byte ASCII', 'Aa1' + 'a'.repeat(70), 73],
  ['72-byte accented Unicode', 'Aa1' + 'é'.repeat(34) + 'a', 72],
  ['73-byte accented Unicode', 'Aa1' + 'é'.repeat(34) + 'aa', 73],
  ['72-byte emoji', 'Aa1' + '😀'.repeat(17) + 'a', 72],
  ['73-byte emoji', 'Aa1' + '😀'.repeat(17) + 'aa', 73],
  ['72-byte Sinhala', 'Aa1' + 'ක'.repeat(23), 72],
  ['73-byte Sinhala', 'Aa1' + 'ක'.repeat(23) + 'a', 73],
  ['72-byte combining characters', 'Aa1' + 'e\u0301'.repeat(23), 72],
  ['73-byte combining characters', 'Aa1' + 'e\u0301'.repeat(23) + 'a', 73]
];

for (const workflow of workflows) {
  test(`${workflow.name} enforces UTF-8 bytes before hashing or account access`, async t => {
    connected(t);
    const validationPassed = new Error('Reached stubbed account boundary');
    let lookups = 0;
    const stop = () => { lookups++; throw validationPassed; };
    t.mock.method(HostelVilla, 'findOne', stop);
    t.mock.method(User, 'findById', stop);
    t.mock.method(User, 'findOne', stop);
    t.mock.method(mongoose, 'startSession', stop);
    const hashes = [];
    t.mock.method(bcrypt, 'hash', async (password, rounds) => {
      hashes.push({ password, rounds }); return 'synthetic-hash';
    });
    for (const [label, password, bytes] of cases) {
      await t.test(label, async () => {
        assert.equal(Buffer.byteLength(password, 'utf8'), bytes);
        assert.equal(bcrypt.truncates(password), bytes > 72);
        const previousLookups = lookups, previousHashes = hashes.length;
        const response = await invoke(workflow, workflow.body(password));
        if (bytes > 72) {
          assert.equal(response.status, 400);
          assert.equal(response.body.success, false);
          assert.equal(response.body.message, limitMessage);
          if (workflow.path === '/change-password') assert.deepEqual(response.body.fieldErrors, { newPassword: [limitMessage] });
          assert.equal(response.error, undefined);
          assert.equal(lookups, previousLookups);
          assert.equal(hashes.length, previousHashes);
        } else {
          assert.equal(response.error, validationPassed, 'valid password must pass validation');
          assert.equal(lookups, previousLookups + 1);
          if (['/reset-password', '/password-reset-requests'].includes(workflow.path)) {
            assert.deepEqual(hashes.at(-1), { password, rounds: 12 });
          }
        }
      });
    }
    for (const password of workflow.path.includes('register') || workflow.path === '/change-password'
      ? ['Aa1short', 'alllowercase123', 'ALLUPPERCASE123', 'NoDigitsHere'] : ['short12']) {
      const previousLookups = lookups, previousHashes = hashes.length;
      assert.equal((await invoke(workflow, workflow.body(password))).status, 400);
      assert.equal(lookups, previousLookups);
      assert.equal(hashes.length, previousHashes);
    }
    if (workflow.path === '/password-reset-requests') {
      // Recovery retains its existing minimum of eight and no complexity rule.
      assert.equal((await invoke(workflow, workflow.body('abcdefgh'))).error, validationPassed);
    }
  });
}

test('recovery byte-limit errors and eligible/unknown account responses remain account-independent', async t => {
  connected(t);
  let matched = false;
  const user = { _id: '507f1f77bcf86cd799439011', role: 'student' };
  const hashes = [];
  t.mock.method(bcrypt, 'hash', async (password, rounds) => { hashes.push({ password, rounds }); return 'synthetic-hash'; });
  t.mock.method(User, 'findOne', () => ({ select: async () => matched ? user : null }));
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async callback => callback(), endSession: async () => {}
  }));
  t.mock.method(PasswordResetRequest, 'findOne', () => ({ session: async () => ({ updatedAt: new Date(0) }) }));
  t.mock.method(PasswordResetRequest, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(AuditLog, 'create', async () => []);
  const workflow = workflows.find(item => item.path === '/password-reset-requests');
  const responses = [];
  for (matched of [false, true]) {
    const overlong = await invoke(workflow, workflow.body('Aa1' + 'é'.repeat(35)));
    assert.deepEqual(overlong.body, { success: false, message: limitMessage });
    responses.push(await invoke(workflow, workflow.body('abcdefgh')));
  }
  assert.deepEqual(responses[0], responses[1]);
  assert.equal(responses[0].status, 202);
  assert.match(responses[0].body.message, /^If the account is eligible/);
  assert.deepEqual(hashes, Array(2).fill({ password: 'abcdefgh', rounds: 12 }));
});

test('login still accepts legacy over-72-byte input for every role without disclosing account existence', async t => {
  connected(t);
  t.mock.method(User, 'findOne', () => ({ select: async () => null }));
  const supplied = [];
  t.mock.method(bcrypt, 'compare', async password => { supplied.push(password); return false; });
  const password = 'Aa1' + 'é'.repeat(35);
  for (const role of ['student', 'warden', 'admin']) {
    const response = await invoke({ path: '/login' }, { role, registrationNumber: 'SYNTHETIC/UNKNOWN', password });
    assert.equal(response.status, 401);
    assert.equal(response.body.success, false);
    assert.equal(response.error, undefined);
  }
  assert.deepEqual(supplied, Array(3).fill(password));
});

test('Admin recovery uses the same error for an unknown account, absent key, and incorrect key', async t => {
  connected(t);
  let account;
  t.mock.method(User, 'findOne', () => ({ select: async () => account }));
  const comparisons = [];
  t.mock.method(bcrypt, 'compare', async (value, hash) => {
    comparisons.push({ value, hash }); return false;
  });
  const responses = [];
  for (account of [null, { _id: 'synthetic-admin' }, { _id: 'synthetic-admin', adminRecoveryKeyHash: 'synthetic-key-hash' }]) {
    responses.push(await invoke({ path: '/admin-recovery/verify' }, {
      registrationNumber: 'SYNTHETIC/ADMIN', recoveryKey: 'k'.repeat(32)
    }));
  }
  assert.equal(comparisons.length, 3, 'unknown/unprovisioned accounts must still compare the dummy hash');
  assert.equal(comparisons[0].hash, comparisons[1].hash);
  assert.equal(comparisons[2].hash, 'synthetic-key-hash');
  for (const response of responses) assert.deepEqual(response, {
    status: 401, body: { success: false, code: 'INVALID_RECOVERY_DETAILS', message: 'Administrator identifier or recovery key is incorrect.' }
  });
});
