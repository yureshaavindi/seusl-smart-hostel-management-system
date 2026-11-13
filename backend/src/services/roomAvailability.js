import HostelRoom from '../models/HostelRoom.js';
import Allocation from '../models/Allocation.js';

const typed = room => ['male', 'female'].includes(room.hostelType);
const reference = value => String(value?._id || value || '');
const location = room => `${room.villa}:${room.building || ''}:${room.floor}:${room.roomNumber}`;

// Pure, conservative assessment. No allocation, counter, or legacy field is repaired.
export function assessRoomAvailability(rooms, allocations) {
  // Only an explicit release proves a historical record no longer occupies a
  // bed. Missing/invalid legacy status is uncertain, never evidence of vacancy.
  const active = allocations.filter(item => item.status !== 'Released');
  const byId = new Map(rooms.map(room => [reference(room._id), room]));
  const byName = new Map(rooms.map(room => [room.roomId, room]));
  const states = new Map(rooms.filter(typed).map(room => [reference(room._id), {
    room, beds: new Set(), count: 0, issues: new Set(), uncertain: false
  }]));
  const studentCounts = new Map();
  for (const item of active) {
    if (item.student) studentCounts.set(reference(item.student), (studentCounts.get(reference(item.student)) || 0) + 1);
  }
  for (const item of active) {
    const linked = [byId.get(reference(item.room)), byName.get(item.roomId)].filter(Boolean);
    const candidates = new Set(linked.filter(typed));
    if (linked.some(room => typed(room) && item.hostelType && room.hostelType !== item.hostelType)) {
      for (const room of rooms.filter(typed)) {
        if (room.hostelType === item.hostelType && (!item.villa || room.villa === item.villa)) candidates.add(room);
      }
    }
    // An untyped legacy room may correspond to either section. Block every
    // plausible counterpart, without guessing or remapping the allocation.
    for (const legacy of linked.filter(room => !typed(room))) {
      for (const room of rooms.filter(typed)) {
        if (location(room) === location(legacy) && (!item.hostelType || item.hostelType === room.hostelType)) candidates.add(room);
      }
    }
    if (!candidates.size) {
      for (const room of rooms.filter(typed)) {
        const alias = room.roomId.replace(/^[MF]-/, '');
        if (item.roomId === alias && (!item.hostelType || item.hostelType === room.hostelType)) candidates.add(room);
      }
    }
    if (!candidates.size) {
      // Unresolved references could occupy any room in the known scope.
      for (const room of rooms.filter(typed)) {
        if ((!item.hostelType || item.hostelType === room.hostelType) && (!item.villa || item.villa === room.villa)) candidates.add(room);
      }
      // Invalid legacy scope cannot be used to claim the inventory is empty.
      if (!candidates.size) for (const room of rooms.filter(typed)) candidates.add(room);
    }
    for (const room of candidates) {
      const state = states.get(reference(room._id));
      if (item.status === 'Active') state.count += 1;
      const validReference = reference(item.room) === reference(room._id) && item.roomId === room.roomId;
      const validScope = item.status === 'Active' && item.hostelType === room.hostelType && item.villa === room.villa;
      const validBed = Number.isInteger(room.capacity) && room.capacity >= 1 && room.capacity <= 4 &&
        /^B[1-4]$/.test(item.bedNumber || '') && Number(item.bedNumber.slice(1)) <= room.capacity;
      if (!validReference || !validScope) { state.issues.add('AMBIGUOUS_ALLOCATION'); state.uncertain = true; }
      if (!validBed || state.beds.has(item.bedNumber)) { state.issues.add('INVALID_OR_DUPLICATE_BED'); state.uncertain = true; }
      if (!item.student || studentCounts.get(reference(item.student)) > 1) { state.issues.add('INVALID_OR_DUPLICATE_STUDENT'); state.uncertain = true; }
      if (validBed) state.beds.add(item.bedNumber);
    }
  }
  return [...states.values()].map(({ room, beds, count, issues, uncertain }) => {
    if (!Number.isInteger(room.capacity) || room.capacity < 1 || room.capacity > 4) { issues.add('INVALID_CAPACITY'); uncertain = true; }
    if (count !== room.occupiedBeds) issues.add('OCCUPANCY_MISMATCH');
    // A higher stored counter may represent missing legacy allocations. Do not
    // offer unidentified beds until the discrepancy has been investigated.
    if (!Number.isInteger(room.occupiedBeds) || room.occupiedBeds < 0 || room.occupiedBeds > count || count > room.capacity) uncertain = true;
    const availableBedNumbers = uncertain ? [] : Array.from({ length: room.capacity }, (_, i) => `B${i + 1}`).filter(bed => !beds.has(bed));
    return {
      ...room,
      storedOccupiedBeds: room.occupiedBeds,
      activeAllocationCount: count,
      // Existing clients derive totals as capacity minus occupiedBeds. Treat
      // uncertain slots as unavailable in that contract; retain the observed
      // allocation count separately instead of presenting them as free beds.
      occupiedBeds: room.capacity - availableBedNumbers.length,
      availableBeds: availableBedNumbers.length,
      availableBedNumbers,
      availabilityUncertain: uncertain,
      occupancyIssues: [...issues]
    };
  });
}

export async function readRoomAvailability(scope = {}, session) {
  // One read command supplies both counts and labels, including untyped legacy
  // references. The returned assessment is advisory; allocation writes recheck
  // inside their existing transactions.
  const query = HostelRoom.aggregate([
    { $facet: { rooms: [{ $match: {} }] } },
    { $lookup: { from: Allocation.collection.name, pipeline: [
      { $match: { status: { $ne: 'Released' } } },
      { $project: { room: 1, roomId: 1, hostelType: 1, villa: 1, bedNumber: 1, student: 1, status: 1 } }
    ], as: 'allocations' } }
  ]);
  if (session) query.session(session);
  const [snapshot] = await query;
  return assessRoomAvailability(snapshot?.rooms || [], snapshot?.allocations || [])
    .filter(room => Object.entries(scope).every(([key, value]) => room[key] === value))
    .sort((a, b) => `${a.hostelType}:${location(a)}`.localeCompare(`${b.hostelType}:${location(b)}`, undefined, { numeric: true }));
}

export function allocationConflict(error) {
  return error?.code === 11000 || error?.code === 112 || error?.hasErrorLabel?.('TransientTransactionError');
}
