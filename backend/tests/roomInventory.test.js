import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoomInventory } from '../src/services/roomInventory.js';
import mongoose from 'mongoose';
import Allocation from '../src/models/Allocation.js';

test('room catalog preserves the configured villa room and bed counts and annual fees', () => {
  const rooms = buildRoomInventory();
  assert.equal(rooms.length, 1900);
  assert.equal(rooms.filter(room => room.roomType === 'warden').length, 0, 'staff rooms are stored separately from student room inventory');
  assert.equal(new Set(rooms.map(room => room.hostelType)).size, 2);
  assert.equal(rooms.filter(room => room.villa !== 'Villa 5').length, 1600);
  assert.equal(rooms.filter(room => room.villa === 'Villa 5').length, 300);
  assert.equal(rooms.filter(room => room.roomType === 'Quad').length, 1600);
  assert.equal(rooms.filter(room => room.roomType === 'Double').length, 150);
  assert.equal(rooms.filter(room => room.roomType === 'Single').length, 150);
  assert.equal(rooms.filter(room => room.villa === 'Villa 5').reduce((beds, room) => beds + room.capacity, 0), 450);
  assert.ok(rooms.filter(room => room.villa !== 'Villa 5').every(room => room.annualRoomFee === 2000 && room.capacity === 4));
  assert.ok(rooms.filter(room => room.roomType === 'Double').every(room => room.annualRoomFee === 1000 && room.capacity === 2));
  assert.ok(rooms.filter(room => room.roomType === 'Single').every(room => room.annualRoomFee === 500 && room.capacity === 1));
  assert.ok(rooms.filter(room => room.villa === 'Villa 5').every(room => ['H1', 'H2', 'H3'].includes(room.building) && room.floor === 0));
  assert.equal(new Set(rooms.map(room => room.roomId)).size, 1900);
  assert.equal(rooms.filter(room => room.hostelType === 'male' && room.roomId.startsWith('M-')).length, 950);
  assert.equal(rooms.filter(room => room.hostelType === 'female' && room.roomId.startsWith('F-')).length, 950);
  assert.equal(rooms.filter(room => room.hostelType === 'male' && room.villa === 'Villa 1').length, 200);
  assert.equal(rooms.filter(room => room.hostelType === 'female' && room.villa === 'Villa 1').length, 200);
});

test('allocation validation permits no building code in Villas 1–4 and requires one in Villa 5', async () => {
  const base = {
    hostelType: 'female', student: new mongoose.Types.ObjectId(), room: new mongoose.Types.ObjectId(),
    roomId: 'F-V1-F1-R001', villa: 'Villa 1', building: '', floor: 1, roomNumber: '001',
    bedNumber: 'B1', allocatedBy: new mongoose.Types.ObjectId()
  };
  await assert.doesNotReject(new Allocation(base).validate());
  await assert.rejects(new Allocation({ ...base, villa: 'Villa 5', roomId: 'F-H1-R001', floor: 0 }).validate(), /building/);
  await assert.doesNotReject(new Allocation({ ...base, villa: 'Villa 5', building: 'H1', roomId: 'F-H1-R001', floor: 0 }).validate());
});
