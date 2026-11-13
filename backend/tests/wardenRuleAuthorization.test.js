import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { requireWardenAssignment } from '../src/middleware/auth.js';
import User from '../src/models/User.js';
import HostelVilla from '../src/models/HostelVilla.js';
import HostelRule from '../src/models/HostelRule.js';
import Allocation from '../src/models/Allocation.js';
import PortalNotification from '../src/models/PortalNotification.js';

const id = () => new mongoose.Types.ObjectId().toString();
const content = { title: 'Quiet hours', description: 'Respect quiet hours after ten.', category: 'Conduct' };
const actor = fields => ({ _id: id(), role: 'warden', gender: 'Female', hostelType: 'female', assignedVilla: 'Villa 1', status: 'Approved', isActive: true, tokenVersion: 0, ...fields });
function query(value) {
  return { select() { return this; }, populate() { return this; }, sort() { return this; }, session() { return this; },
    lean: async () => structuredClone(value), then(resolve, reject) { return Promise.resolve(structuredClone(value)).then(resolve, reject); } };
}
function matches(row, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some(branch => matches(row, branch));
    if (key === '$and') return value.every(branch => matches(row, branch));
    if (value === null) return row[key] == null;
    if (value instanceof Date) return row[key]?.getTime() === value.getTime();
    return String(row[key]) === String(value);
  });
}

async function fixture(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  const users = new Map(), rules = [], writes = [], recipients = [], villaLookups = [];
  const warden = actor(), admin = actor({ role: 'admin', hostelType: undefined, assignedVilla: undefined, gender: undefined });
  users.set(warden._id, warden); users.set(admin._id, admin);
  const configs = ['female', 'male'].flatMap(hostelType => Array.from({ length: 5 }, (_, index) => ({ hostelType, name: `Villa ${index + 1}`, genderCategory: hostelType === 'female' ? 'girls' : 'boys' })));
  t.mock.method(User, 'findById', value => query(users.get(String(value)) || null));
  t.mock.method(HostelVilla, 'findOne', filter => { villaLookups.push(filter); return query(configs.find(row => matches(row, filter)) || null); });
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async callback => callback(), endSession: async () => {} }));
  t.mock.method(Allocation, 'distinct', (field, filter) => { recipients.push(filter); return query([]); });
  t.mock.method(Allocation, 'findOne', filter => query(filter.student ? { hostelType: 'female', villa: 'Villa 1' } : null));
  t.mock.method(HostelRule, 'create', async rows => rows.map(fields => {
    const row = { _id: id(), notificationVersion: 1, createdAt: new Date(), updatedAt: new Date(), ...fields };
    writes.push('create'); rules.push(row); return structuredClone(row);
  }));
  t.mock.method(HostelRule, 'find', filter => query(rules.filter(row => matches(row, filter))));
  t.mock.method(HostelRule, 'findById', value => query(rules.find(row => row._id === String(value))));
  t.mock.method(HostelRule, 'findOne', filter => query(rules.find(row => matches(row, filter)) || null));
  t.mock.method(HostelRule, 'findOneAndUpdate', async (filter, update) => {
    const row = rules.find(item => matches(item, filter));
    if (!row) return null;
    writes.push('update'); Object.assign(row, update.$set); return structuredClone(row);
  });
  t.mock.method(HostelRule, 'findOneAndDelete', async filter => {
    const index = rules.findIndex(row => matches(row, filter));
    if (index < 0) return null;
    writes.push('delete'); return rules.splice(index, 1)[0];
  });
  t.mock.method(HostelRule, 'exists', async filter => rules.find(row => matches(row, filter)) || null);
  t.mock.method(PortalNotification, 'create', () => { throw new Error('No fixture recipients; notification creation should not run'); });
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  async function request(user, method = 'GET', body, ruleId) {
    if (user) users.set(user._id, user);
    const cookie = user ? `seusl_session=${jwt.sign({ role: user.role, ver: 0 }, process.env.JWT_SECRET, {
      subject: user._id, issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web', expiresIn: '5m'
    })}` : undefined;
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/hostel-rules${ruleId ? `/${ruleId}` : ''}`, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined
    });
    return { status: response.status, body: await response.json() };
  }
  return { warden, admin, users, rules, writes, recipients, villaLookups, configs, request };
}

test('valid Warden creates, edits and deletes an owned rule only in the assigned villa', async t => {
  const f = await fixture(t);
  const created = await f.request(f.warden, 'POST', content);
  assert.equal(created.status, 201);
  assert.equal(created.body.rule.hostelType, 'female');
  assert.equal(created.body.rule.villa, 'Villa 1');
  assert.equal(created.body.rule.published, true);
  assert.equal(created.body.rule.important, false);
  assert.deepEqual(f.recipients[0], { status: 'Active', hostelType: 'female', villa: 'Villa 1' });
  assert.equal((await f.request(f.warden, 'PATCH', { description: 'Updated villa rule.' }, created.body.rule._id)).status, 200);
  assert.equal((await f.request(f.warden)).body.rules.length, 1);
  assert.equal((await f.request(f.warden, 'DELETE', undefined, created.body.rule._id)).status, 200);
  assert.equal(f.rules.length, 0);
  assert.ok(f.villaLookups.every(filter => filter.hostelType === 'female' && filter.name === 'Villa 1'));
});

test('valid assignments remain usable in all five villas of both hostel sections', async t => {
  const f = await fixture(t);
  for (const hostelType of ['female', 'male']) {
    for (let number = 1; number <= 5; number += 1) {
      const user = actor({ hostelType, gender: hostelType === 'female' ? 'Female' : 'Male', assignedVilla: `Villa ${number}` });
      const response = await f.request(user, 'POST', content);
      assert.equal(response.status, 201);
      assert.equal(response.body.rule.hostelType, hostelType);
      assert.equal(response.body.rule.villa, user.assignedVilla);
    }
  }
});

test('missing, null, invalid or mismatched assignments deny every rule operation before writes', async t => {
  const f = await fixture(t);
  for (const fields of [
    { assignedVilla: undefined }, { assignedVilla: null }, { assignedVilla: '' }, { assignedVilla: 'Villa 6' },
    { assignedVilla: ['Villa 1'] }, { hostelType: null }, { hostelType: 'invalid' }, { gender: 'Male' },
    { status: 'Pending Approval' }, { isActive: false }, { isRemoved: true }
  ]) {
    const user = actor(fields);
    for (const [method, body, ruleId] of [['GET'], ['POST', content], ['PATCH', { title: 'Changed title' }, id()], ['DELETE', undefined, id()]]) {
      const response = await f.request(user, method, body, ruleId);
      assert.ok([401, 403].includes(response.status), `${method}: ${JSON.stringify(fields)}`);
      assert.equal(response.body.success, false);
    }
  }
  assert.equal(f.writes.length, 0);
  assert.equal(f.recipients.length, 0);
});

test('missing or incompatible villa configuration is denied without repairing it', async t => {
  const f = await fixture(t);
  const config = f.configs.find(item => item.hostelType === 'female' && item.name === 'Villa 1');
  config.genderCategory = 'boys';
  assert.equal((await f.request(f.warden, 'POST', content)).status, 403);
  f.configs.splice(f.configs.indexOf(config), 1);
  assert.equal((await f.request(f.warden, 'POST', content)).status, 403);
  assert.equal(f.writes.length, 0);
});

test('Warden cannot request global scope, another villa or another hostel on creation', async t => {
  const f = await fixture(t);
  for (const scope of [{ hostelType: null }, { villa: null }, { hostelType: 'male' }, { villa: 'Villa 2' }, { hostelType: null, villa: null }]) {
    assert.equal((await f.request(f.warden, 'POST', { ...content, ...scope })).status, 403);
  }
  assert.equal(f.writes.length, 0);
  assert.equal((await f.request(f.warden, 'POST', { ...content, hostelType: 'female', villa: 'Villa 1' })).status, 201);
});

test('Warden cannot edit/delete other owners, other villas, other hostels or legacy global rules', async t => {
  const f = await fixture(t);
  for (const scope of [
    { createdBy: id(), hostelType: 'female', villa: 'Villa 1' },
    { createdBy: f.warden._id, hostelType: 'female', villa: 'Villa 2' },
    { createdBy: f.warden._id, hostelType: 'male', villa: 'Villa 1' },
    { createdBy: f.warden._id, hostelType: 'female', villa: null }
  ]) {
    const row = { _id: id(), ...content, published: true, updatedAt: new Date(), ...scope };
    f.rules.push(row);
    assert.equal((await f.request(f.warden, 'PATCH', { title: 'Unauthorized edit' }, row._id)).status, 403);
    assert.equal((await f.request(f.warden, 'DELETE', undefined, row._id)).status, 403);
    assert.equal(row.title, content.title);
  }
  assert.equal(f.writes.length, 0);
});

test('Warden cannot broaden an existing rule scope or change publication controls', async t => {
  const f = await fixture(t);
  const row = (await f.request(f.warden, 'POST', content)).body.rule;
  for (const fields of [{ villa: null }, { hostelType: null }, { villa: 'Villa 2' }, { published: false }, { important: true }]) {
    assert.equal((await f.request(f.warden, 'PATCH', fields, row._id)).status, 403);
  }
  assert.deepEqual(f.writes, ['create']);
});

test('Admin retains global/hostel/villa rules and students retain published scope visibility', async t => {
  const f = await fixture(t);
  for (const scope of [
    { hostelType: null, villa: null }, { hostelType: 'female', villa: null },
    { hostelType: 'female', villa: 'Villa 1' }, { hostelType: 'female', villa: 'Villa 2' },
    { hostelType: 'male', villa: null }, { hostelType: 'female', villa: 'Villa 1', published: false }
  ]) assert.equal((await f.request(f.admin, 'POST', { ...content, ...scope })).status, 201);
  assert.equal(f.villaLookups.length, 0, 'Admin global scope must not require a Warden assignment');
  const student = actor({ role: 'student', assignedVilla: undefined });
  const visible = await f.request(student);
  assert.equal(visible.body.rules.length, 3);
  assert.equal((await f.request(student, 'POST', content)).status, 403);
  const row = f.rules[0];
  assert.equal((await f.request(f.admin, 'PATCH', { description: 'Updated global Admin rule' }, row._id)).status, 200);
  assert.equal((await f.request(f.admin, 'DELETE', undefined, row._id)).status, 200);
  assert.equal((await f.request(null)).status, 401);
});

test('configuration read failure propagates an error and never authorizes the operation', async t => {
  t.mock.method(HostelVilla, 'findOne', () => { throw new Error('Injected villa lookup failure'); });
  let allowed = false, failure;
  await requireWardenAssignment({ user: actor() }, {}, error => { if (error) failure = error; else allowed = true; });
  assert.equal(allowed, false);
  assert.match(failure.message, /Injected villa lookup failure/);
});
