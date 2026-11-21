import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import routes from '../src/routes/profile.js';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import Request from '../src/models/RegistrationNumberChangeRequest.js';
import Notification from '../src/models/PortalNotification.js';
import AuditLog from '../src/models/AuditLog.js';
import Obligation from '../src/models/AnnualFeeObligation.js';
import PasswordResetToken from '../src/models/PasswordResetToken.js';
import { adminNumberInput, profileInput, publicProfile, registrationNumberError } from '../src/services/profilePolicy.js';

const userId = '507f1f77bcf86cd799439011', adminId = '507f1f77bcf86cd799439012';
const stamp = new Date('2026-01-01T00:00:00Z');
const plain = { _id: userId, fullName: 'Test User', email: 'user@gmail.com', phone: '+94770000000', address: 'Test address', role: 'student',
  gender: 'Female', hostelType: 'female', registrationNumber: 'SEU/IS/21/ICT/001', status: 'Approved', isActive: true, isRemoved: false, tokenVersion: 0, updatedAt: stamp };
const query = value => ({ select() { return this; }, session() { return this; }, lean: async () => value,
  sort() { return this; }, skip() { return this; }, limit() { return this; }, populate() { return this; },
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
async function invoke(path, method, user, body = {}, params = {}, search = {}) {
  const result = { status: 200, cookies: [] };
  const res = { status(code) { result.status = code; return this; }, json(value) { result.body = value; return this; }, cookie(...args) { result.cookies.push(args); return this; } };
  const handler = routes.stack.find(item => item.route?.path === path && item.route.methods[method]).route.stack.at(-1).handle;
  await handler({ user, body, params, query: search }, res, error => { result.error = error; });
  return result;
}

test('profile schemas reject mass assignment and identifiers obey existing role formats', () => {
  const details = { fullName: 'Test User', email: 'USER@GMAIL.COM', phone: '+94770000000', address: 'Test address', expectedUpdatedAt: stamp.toISOString() };
  assert.equal(profileInput.parse(details).email, 'user@gmail.com');
  for (const key of ['_id', 'role', 'registrationNumber', 'passwordHash', 'tokenVersion', 'hostelType', 'assignedVilla']) assert.equal(profileInput.safeParse({ ...details, [key]: 'injected' }).success, false);
  assert.equal(Object.keys(profileInput.safeParse({}).error.flatten().fieldErrors).length, 4);
  assert.equal(registrationNumberError('SEU/IS/21/ICT/002', plain), null);
  assert.ok(registrationNumberError('invalid', plain));
  for (const hostelType of ['male', 'female']) for (let villa = 1; villa <= 5; villa++) {
    const warden = { role: 'warden', hostelType, gender: hostelType === 'male' ? 'Male' : 'Female', assignedVilla: `Villa ${villa}` };
    assert.equal(registrationNumberError(`SW/${hostelType === 'male' ? 'M' : 'F'}/V${villa}/02`, warden), null);
    assert.ok(registrationNumberError(`SW/${hostelType === 'male' ? 'F' : 'M'}/V${villa}/02`, warden));
  }
  assert.ok(registrationNumberError('SW/F/V1/02', { role: 'warden', hostelType: 'female', gender: 'Female', assignedVilla: null }));
  assert.equal(registrationNumberError('ADMIN-NEW', { role: 'admin' }), null);
  assert.equal(adminNumberInput.safeParse({ registrationNumber: '', currentPassword: 'x' }).success, false);
  const safe = publicProfile({ ...plain, passwordHash: 'never-return', adminRecoveryKeyHash: 'never-return', tokenVersion: 4 });
  for (const key of ['passwordHash', 'adminRecoveryKeyHash', 'tokenVersion']) assert.equal(safe[key], undefined);
});

for (const role of ['student', 'warden', 'admin']) {
  test(`${role} can update only their own permitted profile fields`, async t => {
    let write;
    t.mock.method(User, 'findOneAndUpdate', (filter, update) => {
      write = { filter, update }; return query({ ...plain, role, ...update.$set, passwordHash: 'hidden' });
    });
    const response = await invoke('/profile', 'patch', { ...plain, role }, {
      fullName: 'Updated Name', email: 'UPDATED@GMAIL.COM', phone: '+94770000001', address: 'Updated address', expectedUpdatedAt: stamp.toISOString()
    });
    assert.equal(response.status, 200); assert.equal(response.body.profile.fullName, 'Updated Name');
    assert.equal(response.body.profile.passwordHash, undefined);
    assert.equal(write.filter._id, userId); assert.equal(write.filter.role, role);
    assert.equal(write.filter.updatedAt.toISOString(), stamp.toISOString());
    assert.deepEqual(Object.keys(write.update.$set).sort(), ['address', 'email', 'fullName', 'phone']);
  });
}

test('profile updates handle stale state and duplicate emails without leaking account details', async t => {
  const details = { fullName: 'Test User', email: 'user@gmail.com', phone: '+94770000000', address: 'Test address', expectedUpdatedAt: stamp.toISOString() };
  t.mock.method(User, 'findOneAndUpdate', () => query(null));
  assert.equal((await invoke('/profile', 'patch', plain, details)).status, 409);
  t.mock.method(User, 'findOneAndUpdate', () => { throw Object.assign(new Error('duplicate'), { code: 11000, keyPattern: { email: 1 } }); });
  const duplicate = await invoke('/profile', 'patch', plain, details);
  assert.equal(duplicate.status, 409); assert.ok(duplicate.body.fieldErrors.email);
  assert.equal((await invoke('/profile', 'patch', plain, { ...details, email: 'someone@example.com' })).status, 400);
});

test('own request history cannot query another user and reports Pending requests across all pages', async t => {
  let scope;
  t.mock.method(Request, 'find', filter => { scope = filter; return query([]); });
  t.mock.method(Request, 'countDocuments', async () => 25);
  t.mock.method(Request, 'exists', filter => { assert.equal(filter.user, userId); assert.equal(filter.status, 'Pending'); return query({ _id: userId }); });
  const result = await invoke('/profile/registration-number-requests', 'get', plain, {}, {}, { page: '2' });
  assert.equal(scope.user, userId); assert.equal(result.body.hasPendingRequest, true); assert.equal(result.body.pagination.totalPages, 2);
  assert.equal((await invoke('/profile/registration-number-requests', 'get', plain, {}, {}, { user: adminId })).status, 400);
});

function workflow(t) {
  const state = { user: { ...plain }, request: null, cacheNumber: plain.registrationNumber, notifications: [], audits: [], tokensDeleted: 0 };
  let tick = 0, queue = Promise.resolve();
  t.mock.method(mongoose, 'startSession', async () => ({
    async withTransaction(callback) {
      const beforeMe = queue; let release; queue = new Promise(resolve => { release = resolve; }); await beforeMe;
      const snapshot = structuredClone(state);
      try { await callback(); } catch (error) { Object.assign(state, snapshot); throw error; } finally { release(); }
    }, async endSession() {}
  }));
  t.mock.method(User, 'findOne', () => query(structuredClone(state.user)));
  t.mock.method(User, 'findById', () => query(structuredClone(state.user)));
  t.mock.method(User, 'exists', () => query(null));
  t.mock.method(User, 'find', () => query([{ _id: adminId }]));
  t.mock.method(User, 'updateOne', async (filter, update) => {
    if (filter.registrationNumberChangeRequest === null && state.user.registrationNumberChangeRequest) return { modifiedCount: 0 };
    if (filter.registrationNumberChangeRequest && String(filter.registrationNumberChangeRequest) !== String(state.user.registrationNumberChangeRequest)) return { modifiedCount: 0 };
    Object.assign(state.user, update.$set || {});
    if (state.user.registrationNumberChangeRequest) state.user.registrationNumberChangeRequest = String(state.user.registrationNumberChangeRequest);
    if (update.$unset) delete state.user.registrationNumberChangeRequest;
    return { modifiedCount: 1 };
  });
  t.mock.method(User, 'findOneAndUpdate', (filter, update) => {
    if (filter.$or && ![undefined, 0].includes(state.user.tokenVersion)) return query(null);
    if (filter.status && filter.status !== state.user.status || filter.isActive && !state.user.isActive || state.user.isRemoved || filter.registrationNumber && filter.registrationNumber !== state.user.registrationNumber) return query(null);
    if (filter.passwordHash && filter.passwordHash !== state.user.passwordHash || filter.tokenVersion !== undefined && filter.tokenVersion !== state.user.tokenVersion) return query(null);
    if (filter.registrationNumberChangeRequest && String(filter.registrationNumberChangeRequest) !== String(state.user.registrationNumberChangeRequest)) return query(null);
    Object.assign(state.user, update.$set); if (update.$unset) delete state.user.registrationNumberChangeRequest;
    if (update.$inc) state.user.tokenVersion += update.$inc.tokenVersion;
    return query(structuredClone(state.user));
  });
  t.mock.method(Request, 'create', async ([record]) => { state.request = { ...record, _id: String(record._id), updatedAt: new Date(stamp.getTime() + ++tick) }; return [state.request]; });
  t.mock.method(Request, 'findOne', filter => query(state.request?.status === filter.status ? structuredClone(state.request) : null));
  t.mock.method(Request, 'findOneAndUpdate', (filter, update) => {
    if (state.request.status !== filter.status) return query(null);
    Object.assign(state.request, update.$set); return query(structuredClone(state.request));
  });
  t.mock.method(Obligation, 'updateMany', async (_filter, update) => { state.cacheNumber = update.$set.registrationNumber; });
  t.mock.method(Notification, 'create', async records => { state.notifications.push(...records); });
  t.mock.method(AuditLog, 'create', async records => { state.audits.push(...records); });
  t.mock.method(PasswordResetToken, 'deleteMany', async () => { state.tokensDeleted++; });
  const request = () => invoke('/profile/registration-number-requests', 'post', state.user, { requestedRegistrationNumber: 'SEU/IS/21/ICT/002', reason: 'Correct a typing mistake.' });
  const review = decision => invoke('/admin/registration-number-requests/:id', 'patch', { _id: adminId, role: 'admin' }, { decision, expectedUpdatedAt: state.request.updatedAt.toISOString() }, { id: state.request._id });
  return { state, request, review };
}

test('requests remain pending, notify Admin, and duplicate pending submissions conflict', async t => {
  const f = workflow(t);
  const results = await Promise.all([f.request(), f.request()]);
  assert.deepEqual(results.map(item => item.status).sort(), [201, 409]);
  assert.equal(f.state.user.registrationNumber, plain.registrationNumber); assert.equal(f.state.request.status, 'Pending');
  assert.equal(f.state.notifications.length, 1); assert.equal(String(f.state.notifications[0].recipient), adminId);
  assert.equal(f.state.audits[0].action, 'registration-number-change-requested');
});

for (const decision of ['Approved', 'Rejected']) {
  test(`${decision} records one decision, notification, audit, and preserves account identity`, async t => {
    const f = workflow(t); await f.request();
    const response = await f.review(decision);
    assert.equal(response.status, 200); assert.equal(f.state.user._id, userId); assert.equal(f.state.request.status, decision);
    assert.equal(f.state.user.registrationNumber, decision === 'Approved' ? 'SEU/IS/21/ICT/002' : plain.registrationNumber);
    assert.equal(f.state.cacheNumber, f.state.user.registrationNumber); assert.equal(f.state.user.registrationNumberChangeRequest, undefined);
    assert.equal(f.state.notifications.length, 2); assert.equal(f.state.audits.length, 2);
    assert.equal((await f.review(decision)).status, 409);
  });
}

test('competing decisions have one winner with serialized transaction stubs', async t => {
  const f = workflow(t); await f.request();
  const results = await Promise.all([f.review('Approved'), f.review('Rejected')]);
  assert.deepEqual(results.map(item => item.status).sort(), [200, 409]); assert.equal(f.state.notifications.length, 2);
});

test('approval revalidates current format and uniqueness before any identifier update', async t => {
  const f = workflow(t); await f.request();
  t.mock.method(User, 'exists', () => query({ _id: adminId }));
  assert.equal((await f.review('Approved')).status, 409);
  assert.equal(f.state.user.registrationNumber, plain.registrationNumber); assert.equal(f.state.request.status, 'Pending');
  t.mock.method(User, 'exists', () => query(null));
  f.state.request.requestedRegistrationNumber = 'INVALID';
  assert.equal((await f.review('Approved')).status, 409); assert.equal(f.state.request.status, 'Pending');
});

test('failed notification or audit rolls back identifier, fee cache, request, and lock together', async t => {
  const f = workflow(t); await f.request(); const before = structuredClone(f.state);
  t.mock.method(Notification, 'create', async () => { throw new Error('notification storage failure'); });
  const failed = await f.review('Approved'); assert.ok(failed.error); assert.deepEqual(f.state, before);
  t.mock.method(Notification, 'create', async records => f.state.notifications.push(...records));
  t.mock.method(AuditLog, 'create', async () => { throw new Error('audit storage failure'); });
  assert.ok((await f.review('Approved')).error); assert.deepEqual(f.state, before);
});

test('Admin identifier change requires current password and refreshes a versioned cookie atomically', async t => {
  const f = workflow(t); Object.assign(f.state.user, { _id: adminId, role: 'admin', registrationNumber: 'ADMIN/OLD', passwordHash: 'original-hash' });
  const previous = process.env.JWT_SECRET; process.env.JWT_SECRET = 'synthetic-profile-test-secret-0123456789';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  t.mock.method(bcrypt, 'compare', async value => value === 'CorrectPassword1');
  const change = password => invoke('/profile/registration-number', 'patch', f.state.user, { registrationNumber: 'ADMIN/NEW', currentPassword: password });
  assert.equal((await change('WrongPassword1')).status, 400); assert.equal(f.state.user.registrationNumber, 'ADMIN/OLD');
  const result = await change('CorrectPassword1'); assert.equal(result.status, 200);
  assert.equal(result.body.profile.passwordHash, undefined); assert.equal(f.state.tokensDeleted, 1);
  const token = jwt.verify(result.cookies[0][1], process.env.JWT_SECRET, { issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web' });
  assert.equal(token.sub, adminId); assert.equal(token.ver, 1); assert.equal(f.state.audits[0].action, 'admin-registration-number-changed');
  assert.equal(result.cookies[0][2].httpOnly, true); assert.equal(result.cookies[0][2].sameSite, 'lax');
});

test('stale Admin reauthentication cannot overwrite a newer password reset', async t => {
  const f = workflow(t); Object.assign(f.state.user, { _id: adminId, role: 'admin', registrationNumber: 'ADMIN/OLD', passwordHash: 'original-hash' });
  t.mock.method(bcrypt, 'compare', async () => { f.state.user.passwordHash = 'newer-recovery-hash'; f.state.user.tokenVersion++; return true; });
  const response = await invoke('/profile/registration-number', 'patch', { ...f.state.user }, { registrationNumber: 'ADMIN/NEW', currentPassword: 'CorrectPassword1' });
  assert.equal(response.status, 409); assert.equal(f.state.user.registrationNumber, 'ADMIN/OLD'); assert.equal(f.state.user.passwordHash, 'newer-recovery-hash');
});

test('Admin identifier changes reject a revoked version even when the password hash is unchanged', async t => {
  const f = workflow(t); Object.assign(f.state.user, { _id: adminId, role: 'admin', registrationNumber: 'ADMIN/OLD', passwordHash: 'original-hash' });
  t.mock.method(bcrypt, 'compare', async () => { f.state.user.tokenVersion++; return true; });
  const response = await invoke('/profile/registration-number', 'patch', { ...f.state.user }, { registrationNumber: 'ADMIN/NEW', currentPassword: 'CorrectPassword1' });
  assert.equal(response.status, 409); assert.equal(f.state.user.registrationNumber, 'ADMIN/OLD'); assert.equal(f.state.user.tokenVersion, 1);
});

test('real middleware denies anonymous access and non-Admin reviews/direct identifier changes', async t => {
  const previous = process.env.JWT_SECRET; process.env.JWT_SECRET = 'synthetic-profile-test-secret-0123456789';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  t.mock.method(User, 'findById', () => query(plain));
  const server = createApp().listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign({ sub: userId, role: 'student', ver: 0 }, process.env.JWT_SECRET, { issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web' });
  for (const [path, method] of [['/profile','GET'], ['/profile','PATCH'], ['/profile/registration-number-requests','POST'], ['/admin/registration-number-requests','GET'], ['/profile/registration-number','PATCH']]) {
    assert.equal((await fetch(base + '/api' + path, { method })).status, 401);
  }
  for (const path of ['/profile/registration-number', '/admin/registration-number-requests/' + userId]) {
    assert.equal((await fetch(base + '/api' + path, { method: 'PATCH', headers: { Cookie: `seusl_session=${token}` } })).status, 403);
  }
});
