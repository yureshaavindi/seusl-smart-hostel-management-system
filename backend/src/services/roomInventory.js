import Hostel from '../models/Hostel.js';
import HostelVilla from '../models/HostelVilla.js';
import HostelRoom from '../models/HostelRoom.js';
import Allocation from '../models/Allocation.js';
import WardenRoom from '../models/WardenRoom.js';
import User from '../models/User.js';

let inventoryPromise;
const villaNames = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4', 'Villa 5'];
const hostelTypes = ['male', 'female'];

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
      } })), { ordered: false });
      await HostelVilla.bulkWrite(hostelTypes.flatMap(hostelType => villaNames.map(name => ({ updateOne: {
        filter: { hostelType, name }, update: { $setOnInsert: {
          hostelType, name, genderCategory: hostelType === 'male' ? 'boys' : 'girls',
          wardenRegistrationCode: hostelType === 'male' ? 'M' : 'F'
        } }, upsert: true
      } }))), { ordered: false });
      await HostelRoom.bulkWrite(rooms.map(room => ({ updateOne: {
        filter: { hostelType: room.hostelType, villa: room.villa, building: room.building, floor: room.floor, roomNumber: room.roomNumber },
        update: { $setOnInsert: room }, upsert: true
      } })), { ordered: false });
      await ensureWardenRooms();
      await reconcileTypedRoomOccupancy();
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
      update: { $set: { roomNumber: room.roomNumber, active: true }, $setOnInsert: { hostelType: room.hostelType, villa: room.villa } },
      upsert: true
    }
  })), { ordered: false });

  const assignedWardens = await User.find({
    role: 'warden',
    status: 'Approved',
    isActive: true,
    isRemoved: { $ne: true },
    hostelType: { $in: hostelTypes },
    assignedVilla: { $in: villaNames }
  }).select('_id hostelType assignedVilla').lean();
  const wardenBySection = new Map(assignedWardens.map(warden => [
    `${warden.hostelType}:${warden.assignedVilla}`,
    warden._id
  ]));
  const existingRooms = await WardenRoom.find({ active: true }).select('hostelType villa warden').lean();
  const existingBySection = new Map(existingRooms.map(room => [`${room.hostelType}:${room.villa}`, room]));
  const staleAssignments = sections.flatMap(room => {
    const key = `${room.hostelType}:${room.villa}`;
    const existing = existingBySection.get(key);
    const expectedWarden = wardenBySection.get(key);
    return existing?.warden && String(existing.warden) !== String(expectedWarden || '') ? [{
      updateOne: {
        filter: { _id: existing._id },
        update: { $unset: { warden: '' } }
      }
    }] : [];
  });
  if (staleAssignments.length) await WardenRoom.bulkWrite(staleAssignments, { ordered: false });
  const assignments = sections.flatMap(room => {
    const key = `${room.hostelType}:${room.villa}`;
    const warden = wardenBySection.get(key);
    const existing = existingBySection.get(key);
    return warden && String(existing?.warden || '') !== String(warden) ? [{
      updateOne: {
        filter: { hostelType: room.hostelType, villa: room.villa },
        update: { $set: { warden } }
      }
    }] : [];
  });
  if (assignments.length) await WardenRoom.bulkWrite(assignments, { ordered: false });
  return sections.length;
}

export async function reconcileTypedRoomOccupancy() {
  const occupancy = await Allocation.aggregate([
    { $match: { status: 'Active', hostelType: { $in: hostelTypes } } },
    { $group: { _id: { hostelType: '$hostelType', roomId: '$roomId' }, count: { $sum: 1 } } }
  ]);
  const occupiedByRoom = new Map(occupancy.map(row => [`${row._id.hostelType}:${row._id.roomId}`, row.count]));
  const typedRooms = await HostelRoom.find({ hostelType: { $in: hostelTypes } }).select('roomId hostelType').lean();
  if (typedRooms.length) await HostelRoom.bulkWrite(typedRooms.map(room => ({ updateOne: {
    filter: { roomId: room.roomId, hostelType: room.hostelType },
    update: { $set: { occupiedBeds: occupiedByRoom.get(`${room.hostelType}:${room.roomId}`) || 0 } }
  } })), { ordered: false });
  return typedRooms.length;
}

export function resetRoomInventoryInitializationForTests() { inventoryPromise = undefined; }
