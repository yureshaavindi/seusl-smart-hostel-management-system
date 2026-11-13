import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import WardenRoom from '../src/models/WardenRoom.js';

test('warden room records use a villa-specific staff room and optional approved assignment', async () => {
  const room = new WardenRoom({ hostelType: 'female', villa: 'Villa 1', roomNumber: 'V1' });
  await assert.doesNotReject(room.validate());
  assert.equal(room.active, true);
  assert.equal(room.warden, undefined);
});

test('warden rooms reject an incorrect section, villa, or room number', async () => {
  const room = new WardenRoom({
    hostelType: 'other', villa: 'Villa 6', roomNumber: 'R001', warden: new mongoose.Types.ObjectId()
  });
  await assert.rejects(room.validate());
});

test('warden room indexes enforce one room per hostel villa and one room per warden', () => {
  const indexes = WardenRoom.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.hostelType === 1 && keys.villa === 1 && options.unique));
  assert.ok(indexes.some(([keys, options]) => keys.warden === 1 && options.unique && options.sparse));
});
