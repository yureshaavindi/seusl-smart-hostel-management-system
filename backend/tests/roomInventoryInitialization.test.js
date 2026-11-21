import test from 'node:test';
import assert from 'node:assert/strict';
import { assertMissingRoomInventoryState } from '../src/services/roomInventory.js';

test('empty inventory is eligible for existing-database initialization', () => {
  assert.doesNotThrow(() => assertMissingRoomInventoryState({ hostels: 0, villas: 0, rooms: 0, wardenRooms: 0, allocations: 0 }));
});

test('repeated initialization is refused after inventory exists', () => {
  assert.throws(
    () => assertMissingRoomInventoryState({ hostels: 2, villas: 10, rooms: 1900, wardenRooms: 10, allocations: 0 }),
    /all inventory collections to be empty/
  );
});

test('partially populated inventory is refused as unsafe', () => {
  assert.throws(
    () => assertMissingRoomInventoryState({ hostels: 2, villas: 10, rooms: 1, wardenRooms: 0, allocations: 0 }),
    /hostels \(2\).*villas \(10\).*rooms \(1\)/
  );
});

test('orphan allocations also make initialization unsafe', () => {
  assert.throws(
    () => assertMissingRoomInventoryState({ hostels: 0, villas: 0, rooms: 0, wardenRooms: 0, allocations: 1 }),
    /allocations \(1\)/
  );
});
