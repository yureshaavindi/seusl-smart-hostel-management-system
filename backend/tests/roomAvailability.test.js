import test from 'node:test';
import assert from 'node:assert/strict';
import { assessRoomAvailability, readRoomAvailability, allocationConflict } from '../src/services/roomAvailability.js';
import { reconcileTypedRoomOccupancy, buildRoomInventory, ensureWardenRooms } from '../src/services/roomInventory.js';
import HostelRoom from '../src/models/HostelRoom.js';
import Allocation from '../src/models/Allocation.js';
import WardenRoom from '../src/models/WardenRoom.js';
import User from '../src/models/User.js';

const room = (fields = {}) => ({ _id: 'r1', roomId: 'F-V1-F1-R001', hostelType: 'female', villa: 'Villa 1', building: '', floor: 1, roomNumber: '001', capacity: 4, occupiedBeds: 0, ...fields });
const allocation = (fields = {}) => ({ room: 'r1', roomId: 'F-V1-F1-R001', hostelType: 'female', villa: 'Villa 1', student: 's1', bedNumber: 'B1', status: 'Active', ...fields });

test('availability counts and labels use active allocations without mutating counters or history', () => {
  const rooms = [room()];
  const allocations = [allocation(), allocation({ status: 'Released', bedNumber: 'B2' })];
  const original = structuredClone({ rooms, allocations });
  const [result] = assessRoomAvailability(rooms, allocations);
  assert.equal(result.occupiedBeds, 1);
  assert.equal(result.storedOccupiedBeds, 0);
  assert.equal(result.availableBeds, 3);
  assert.deepEqual(result.availableBedNumbers, ['B2', 'B3', 'B4']);
  assert.deepEqual(result.occupancyIssues, ['OCCUPANCY_MISMATCH']);
  assert.deepEqual({ rooms, allocations }, original);
});

test('catalog capacity remains 1900 rooms and 6850 beds with separate hostel sections', () => {
  const catalog = buildRoomInventory();
  assert.equal(catalog.length, 1900);
  assert.equal(catalog.reduce((sum, item) => sum + item.capacity, 0), 6850);
  for (const hostelType of ['male', 'female']) {
    assert.equal(catalog.filter(item => item.hostelType === hostelType).length, 950);
    assert.equal(new Set(catalog.filter(item => item.hostelType === hostelType).map(item => item.villa)).size, 5);
  }
});

for (const [description, allocations, stored] of [
  ['missing legacy status', [allocation({ status: undefined })], 0],
  ['missing hostel', [allocation({ hostelType: undefined })], 1],
  ['missing reference', [allocation({ room: undefined })], 1],
  ['invalid bed', [allocation({ bedNumber: 'B9' })], 1],
  ['missing bed', [allocation({ bedNumber: undefined })], 1],
  ['duplicate bed', [allocation(), allocation({ student: 's2' })], 2],
  ['duplicate student', [allocation(), allocation({ bedNumber: 'B2' })], 2],
  ['missing student', [allocation({ student: undefined })], 1],
  ['stored unidentified occupants', [], 2]
]) {
  test(`${description} never exposes uncertain beds`, () => {
    const [result] = assessRoomAvailability([room({ occupiedBeds: stored })], allocations);
    assert.equal(result.availabilityUncertain, true);
    assert.equal(result.availableBeds, 0);
    assert.equal(result.occupiedBeds + result.availableBeds, 4);
    assert.deepEqual(result.availableBedNumbers, []);
  });
}

test('legacy aliases block both plausible sections, while unrelated rooms remain available', () => {
  const rooms = [room(), room({ _id: 'r2', roomId: 'M-V1-F1-R001', hostelType: 'male' }), room({ _id: 'r3', roomId: 'F-V2-F1-R001', villa: 'Villa 2' })];
  const result = assessRoomAvailability(rooms, [allocation({ room: 'missing', roomId: 'V1-F1-R001', hostelType: undefined })]);
  assert.equal(result[0].availableBeds, 0);
  assert.equal(result[1].availableBeds, 0);
  assert.equal(result[2].availableBeds, 4);
});

test('conflicting room reference and ID block both rooms; unresolved records fail closed in their scope', () => {
  const rooms = [room(), room({ _id: 'r2', roomId: 'F-V1-F1-R002', roomNumber: '002' }), room({ _id: 'r3', roomId: 'M-V1-F1-R001', hostelType: 'male' })];
  const conflicting = assessRoomAvailability(rooms, [allocation({ room: 'r2' })]);
  assert.deepEqual(conflicting.map(item => item.availableBeds), [0, 0, 4]);
  const unresolved = assessRoomAvailability(rooms, [allocation({ room: 'missing', roomId: 'unknown' })]);
  assert.deepEqual(unresolved.map(item => item.availableBeds), [0, 0, 4]);
});

test('a conflicting hostel scope blocks both the referenced room and plausible target rooms', () => {
  const rooms = [room(), room({ _id: 'r2', roomId: 'M-V1-F1-R001', hostelType: 'male' })];
  const result = assessRoomAvailability(rooms, [allocation({ hostelType: 'male' })]);
  assert.deepEqual(result.map(item => item.availableBeds), [0, 0]);
});

test('room reads and discrepancy detection issue only read commands, preserving session and scope', async t => {
  const snapshot = { rooms: [room(), room({ _id: 'r2', roomId: 'M-V1-F1-R001', hostelType: 'male' })], allocations: [allocation()] };
  const pipelines = [], sessions = [];
  t.mock.method(HostelRoom, 'aggregate', pipeline => {
    pipelines.push(pipeline);
    return { session(value) { sessions.push(value); return this; }, then(resolve, reject) { return Promise.resolve([snapshot]).then(resolve, reject); } };
  });
  for (const model of [HostelRoom, Allocation]) {
    for (const method of ['bulkWrite', 'updateOne', 'updateMany', 'create', 'deleteMany', 'init']) t.mock.method(model, method, () => { throw new Error(`Unexpected write: ${method}`); });
  }
  const session = {};
  const records = await readRoomAvailability({ hostelType: 'female' }, session);
  assert.equal(records.length, 1);
  assert.equal(records[0].availableBeds, records[0].availableBedNumbers.length);
  assert.equal(sessions[0], session);
  const discrepancies = await reconcileTypedRoomOccupancy();
  assert.equal(discrepancies.length, 1);
  assert.equal(discrepancies[0].storedOccupiedBeds, 0);
  assert.equal(discrepancies[0].activeAllocationCount, 1);
  assert.equal(pipelines.length, 2);
  assert.equal(pipelines[0][1].$lookup.from, Allocation.collection.name);
});

test('allocation conflict classification handles duplicates and retryable write conflicts', () => {
  for (const error of [{ code: 11000 }, { code: 112 }, { hasErrorLabel: label => label === 'TransientTransactionError' }]) assert.equal(Boolean(allocationConflict(error)), true);
  assert.equal(Boolean(allocationConflict(new Error('unrelated failure'))), false);
});

test('explicit Warden-room provisioning only inserts missing rooms and never repairs assignments', async t => {
  let writes;
  t.mock.method(WardenRoom, 'bulkWrite', async (operations, options) => { writes = operations; assert.equal(options.timestamps, false); });
  t.mock.method(User, 'find', () => { throw new Error('Provisioning must not infer Warden assignments'); });
  assert.equal(await ensureWardenRooms(), 10);
  assert.equal(writes.length, 10);
  for (const operation of writes) {
    assert.deepEqual(Object.keys(operation.updateOne.update), ['$setOnInsert']);
    assert.equal(operation.updateOne.update.$setOnInsert.warden, undefined);
  }
});
