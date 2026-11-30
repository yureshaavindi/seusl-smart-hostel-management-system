import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import roomRoutes from '../src/routes/rooms.js';
import adminRoutes from '../src/routes/admin.js';
import messageRoutes from '../src/routes/messages.js';
import Hostel from '../src/models/Hostel.js';
import HostelVilla from '../src/models/HostelVilla.js';
import HostelRoom from '../src/models/HostelRoom.js';
import WardenRoom from '../src/models/WardenRoom.js';
import Allocation from '../src/models/Allocation.js';
import User from '../src/models/User.js';
import WardenMessage from '../src/models/WardenMessage.js';
import MaintenanceComplaint from '../src/models/MaintenanceComplaint.js';
import AuditLog from '../src/models/AuditLog.js';
import AnnualFeeObligation from '../src/models/AnnualFeeObligation.js';
import FeePayment from '../src/models/FeePayment.js';
import DemoFeeTransaction from '../src/models/DemoFeeTransaction.js';
import HostelPaymentSetting from '../src/models/HostelPaymentSetting.js';

function query(value) {
  return { select() { return this; }, sort() { return this; }, populate() { return this; }, skip() { return this; }, limit() { return this; },
    lean: async () => value, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } };
}

async function invoke(router, path, req = {}) {
  const candidates = router.stack.filter(layer => layer.route?.path === path);
  const handler = (candidates.find(layer => layer.route.methods.get) || candidates[0]).route.stack.at(-1).handle;
  const result = { status: 200, headers: {} };
  const res = {
    status(value) { result.status = value; return this; },
    set(name, value) { result.headers[name] = value; return this; },
    json(value) { result.body = value; return this; }
  };
  await handler({ query: {}, params: {}, user: { _id: '000000000000000000000001', hostelType: 'female', assignedVilla: 'Villa 1' }, ...req }, res, error => { throw error; });
  return result;
}

const rooms = [{ _id: 'r1', roomId: 'F-V1-F1-R001', hostelType: 'female', villa: 'Villa 1', building: '', floor: 1, roomNumber: '001', capacity: 4, occupiedBeds: 0, roomType: 'Quad', annualRoomFee: 2000 }];
const allocations = [{ room: 'r1', roomId: rooms[0].roomId, hostelType: 'female', villa: 'Villa 1', student: 's1', bedNumber: 'B1', status: 'Active' }];

function readFixture(t, snapshot = { rooms, allocations }) {
  const models = [Hostel, HostelVilla, HostelRoom, WardenRoom, Allocation, User, WardenMessage, MaintenanceComplaint, HostelPaymentSetting];
  for (const model of models) {
    for (const method of ['bulkWrite', 'create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'deleteMany', 'init']) {
      t.mock.method(model, method, () => { throw new Error(`GET attempted ${model.modelName}.${method}`); });
    }
    t.mock.method(model, 'find', () => query([]));
    t.mock.method(model, 'findOne', () => query(null));
    t.mock.method(model, 'countDocuments', async () => 0);
    t.mock.method(model, 'distinct', async () => []);
  }
  t.mock.method(HostelRoom, 'aggregate', async () => [snapshot]);
  t.mock.method(HostelVilla, 'exists', async () => true);
}

for (const path of ['/public/rooms', '/admin/rooms', '/warden/rooms', '/admin/dashboard/summary', '/warden/dashboard/summary', '/public/wardens/contact-options', '/public/wardens/contact']) {
  test(`${path} is read-only and returns its existing response structure`, async t => {
    readFixture(t);
    const result = await invoke(roomRoutes, path, { query: path === '/public/wardens/contact' ? { hostelType: 'female', villa: '1' } : {} });
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
    if (path === '/public/wardens/contact') {
      assert.equal(result.body.warden, null);
      assert.equal(result.headers['Cache-Control'], 'no-store');
    }
    if (result.body.rooms) {
      assert.equal(result.body.rooms[0].occupiedBeds, 1);
      assert.equal(result.body.rooms[0].availableBeds, 3);
      if (path === '/admin/rooms') {
        assert.deepEqual(result.body.rooms[0].availableBedNumbers, ['B2', 'B3', 'B4']);
        assert.deepEqual(result.body.rooms[0].occupancyIssues, ['OCCUPANCY_MISMATCH']);
      } else assert.equal(result.body.rooms[0].activeAllocationCount, undefined, 'internal diagnostics are not exposed publicly');
    }
    if (result.body.summary) {
      assert.equal(result.body.summary.totalBeds, 4);
      assert.equal(result.body.summary.occupiedBeds, 1);
      assert.equal(result.body.summary.availableBeds, 3);
    }
  });
}

test('public warden contact uses the approved active assignment and exposes only directory fields', async t => {
  readFixture(t);
  const warden = { _id: 'w1', fullName: 'Fixture Warden', phone: '+94 77 000 0123', hostelType: 'female', assignedVilla: 'Villa 1' };
  t.mock.method(User, 'findOne', filter => {
    assert.deepEqual(filter, {
      role: 'warden', hostelType: 'female', assignedVilla: 'Villa 1', status: 'Approved',
      isActive: true, isRemoved: { $ne: true }, publicPhoneApproved: true, phone: { $type: 'string', $ne: '' }
    });
    return query(warden);
  });
  let activeRoom = null;
  t.mock.method(WardenRoom, 'findOne', filter => {
    assert.deepEqual(filter, { hostelType: 'female', villa: 'Villa 1', warden: 'w1', active: true });
    return query(activeRoom);
  });
  const findContact = () => invoke(roomRoutes, '/public/wardens/contact', { query: { hostelType: 'female', villa: '1' } });
  assert.equal((await findContact()).body.warden, null);
  activeRoom = { roomNumber: 'V1' };
  const result = await findContact();
  assert.deepEqual(result.body.warden, {
    fullName: warden.fullName, phone: warden.phone, hostelType: 'female', villa: 'Villa 1', roomNumber: 'V1'
  });
});

for (const [router, path] of [[adminRoutes, '/users'], [adminRoutes, '/hostels'], [messageRoutes, '/student/messages']]) {
  test(`${path} no longer initializes global inventory`, async t => {
    readFixture(t);
    const result = await invoke(router, path);
    assert.equal(result.status, 200);
    assert.equal(result.body.success, true);
  });
}

test('empty database returns a clear setup response without provisioning', async t => {
  readFixture(t, { rooms: [], allocations: [] });
  const result = await invoke(roomRoutes, '/public/rooms');
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'INVENTORY_NOT_PROVISIONED');
});

test('uncertain rooms are omitted from public availability', async t => {
  readFixture(t, { rooms, allocations: [{ ...allocations[0], hostelType: undefined }] });
  const result = await invoke(roomRoutes, '/public/rooms');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.rooms, []);
});

test('public fee responses expose current settings without audit fields', async t => {
  readFixture(t);
  t.mock.method(HostelPaymentSetting, 'find', () => query([{
    academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad',
    standardCapacity: 4, annualRoomFee: 2400, createdBy: 'admin-secret'
  }]));
  const result = await invoke(roomRoutes, '/public/payment-settings');
  assert.equal(result.status, 200);
  const femaleVillaOne = result.body.settings.find(setting => setting.hostelType === 'female' && setting.villa === 'Villa 1');
  assert.equal(femaleVillaOne.annualRoomFee, 2400);
  assert.equal(femaleVillaOne.createdBy, undefined);
  assert.equal(result.body.settings.filter(setting => setting.hostelType === 'male').length, 6);
});

for (const path of ['/students/:id/reconcile-allocation', '/students/:id/reconciliation-preference', '/students/:id/remove']) {
  test(`${path} returns conflict when its transaction cannot commit`, async t => {
    // Fake only the readiness getter; no connection is opened.
    Object.defineProperty(mongoose.connection, 'readyState', { get: () => 1, configurable: true });
    t.after(() => { delete mongoose.connection.readyState; });
    for (const model of [AuditLog, AnnualFeeObligation, FeePayment, DemoFeeTransaction]) t.mock.method(model, 'init', async () => {});
    let ended = false;
    t.mock.method(User, 'startSession', async () => ({
      withTransaction: async () => { throw Object.assign(new Error('Concurrent allocation'), { code: 112 }); },
      endSession: async () => { ended = true; }
    }));
    const result = await invoke(adminRoutes, path, {
      params: { id: '000000000000000000000002' },
      body: { hostelType: 'female', preferredVilla: 'Villa 1', preferredRoom: 'F-V1-F1-R001' }
    });
    assert.equal(result.status, 409);
    assert.equal(result.body.code, 'ALLOCATION_CHANGED');
    assert.equal(ended, true);
  });
}
