import Hostel from '../models/Hostel.js';
import HostelVilla from '../models/HostelVilla.js';
import HostelRoom from '../models/HostelRoom.js';
import Allocation from '../models/Allocation.js';
import WardenRoom from '../models/WardenRoom.js';
import { readRoomAvailability } from './roomAvailability.js';

let inventoryPromise;
const villaNames = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const hostelTypes = ['male', 'female'];

export async function readRoomInventoryState() {
  const [hostels, villas, rooms, wardenRooms, allocations] = await Promise.all([
    Hostel.countDocuments(),
    HostelVilla.countDocuments(),
    HostelRoom.countDocuments(),
    WardenRoom.countDocuments(),
    Allocation.countDocuments()
  ]);
  return { hostels, villas, rooms, wardenRooms, allocations };
}

export function assertMissingRoomInventoryState(state) {
  const populated = Object.entries(state).filter(([, count]) => count > 0);
  if (populated.length) {
    throw new Error(`Room inventory initialization requires all inventory collections to be empty; found records in ${populated.map(([name, count]) => `${name} (${count})`).join(', ')}.`);
  }
  return true;
}

export function buildRoomInventory() {
  const rooms = [];
  for (const hostelType of hostelTypes) {
    const prefix = hostelType === 'male' ? 'M' : 'F';
    for (let villa = 1; villa <= 4; villa += 1) {
      for (let floor = 1; floor <= 4; floor += 1) {
        for (let number = 1; number <= 50; number += 1) {
          const roomNumber = String(number).padStart(3, '0');
          rooms.push({ hostelType, roomId: `${prefix}-V${villa}-F${floor}-R${roomNumber}`, villa: `Villa ${villa}`, building: '', floor, roomNumber, roomType: 'Quad', capacity: 4, annualRoomFee: 2000 });
        }
      }
    }
    for (const building of ['H1', 'H2', 'H3']) {
      for (let number = 1; number <= 50; number += 1) {
        const roomNumber = String(number).padStart(3, '0');
        const roomType = number <= 25 ? 'Double' : 'Single';
        rooms.push({ hostelType, roomId: `${prefix}-${building}-R${roomNumber}`, villa: 'Villa 5', building, floor: 0, roomNumber, roomType, capacity: roomType === 'Double' ? 2 : 1, annualRoomFee: roomType === 'Double' ? 1000 : 500 });
      }
    }
  }
  return rooms;
}

// New male/female inventory is initialized independently. Legacy untyped rooms and
// allocations are deliberately left untouched for explicit administrator migration.
export async function ensureRoomInventory() {
  if (!inventoryPromise) {
    inventoryPromise = (async () => {
      const rooms = buildRoomInventory();
      await Promise.all([Hostel.init(), HostelVilla.init(), HostelRoom.init(), WardenRoom.init(), Allocation.init()]);
      await Hostel.bulkWrite(hostelTypes.map(hostelType => ({ updateOne: {
        filter: { hostelType }, update: { $setOnInsert: { hostelType, name: hostelType === 'male' ? 'Male Hostel' : 'Female Hostel' } }, upsert: true
      } })), { ordered: false, timestamps: false });
      await HostelVilla.bulkWrite(hostelTypes.flatMap(hostelType => villaNames.map(name => ({ updateOne: {
        filter: { hostelType, name }, update: { $setOnInsert: {
          hostelType, name, genderCategory: hostelType === 'male' ? 'boys' : 'girls',
          wardenRegistrationCode: hostelType === 'male' ? 'M' : 'F'
        } }, upsert: true
      } }))), { ordered: false, timestamps: false });
      await HostelRoom.bulkWrite(rooms.map(room => ({ updateOne: {
        filter: { hostelType: room.hostelType, villa: room.villa, building: room.building, floor: room.floor, roomNumber: room.roomNumber },
        update: { $setOnInsert: room }, upsert: true
      } })), { ordered: false, timestamps: false });
      await ensureWardenRooms();
      return rooms.length;
    })().catch(error => { inventoryPromise = undefined; throw error; });
  }
  return inventoryPromise;
}

export async function ensureWardenRooms() {
  const sections = hostelTypes.flatMap(hostelType => villaNames.map(villa => ({
    hostelType, villa, roomNumber: `V${villa.slice(-1)}`
  })));
  await WardenRoom.bulkWrite(sections.map(room => ({
    updateOne: {
      filter: { hostelType: room.hostelType, villa: room.villa },
      update: { $setOnInsert: { ...room, active: true } },
      upsert: true
    }
  })), { ordered: false, timestamps: false });
  return sections.length;
}

// Compatibility export for the explicit legacy script: report only, never repair.
export async function reconcileTypedRoomOccupancy() {
  const rooms = await readRoomAvailability();
  return rooms.filter(room => room.occupancyIssues.length || room.availabilityUncertain).map(room => ({
    roomId: room.roomId, hostelType: room.hostelType,
    storedOccupiedBeds: room.storedOccupiedBeds, activeAllocationCount: room.activeAllocationCount,
    availabilityUncertain: room.availabilityUncertain, occupancyIssues: room.occupancyIssues
  }));
}

export function resetRoomInventoryInitializationForTests() { inventoryPromise = undefined; }
