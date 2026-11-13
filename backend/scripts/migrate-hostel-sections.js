import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import Hostel from '../src/models/Hostel.js';
import HostelVilla from '../src/models/HostelVilla.js';
import HostelRoom from '../src/models/HostelRoom.js';
import Allocation from '../src/models/Allocation.js';
import User from '../src/models/User.js';
import { ensureRoomInventory, reconcileTypedRoomOccupancy } from '../src/services/roomInventory.js';
import { backfillLegacyStudentHostels, backfillLegacyWardenHostels } from '../src/services/legacyHostelBackfill.js';

if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in backend/.env before running this migration.');

try {
  await mongoose.connect(process.env.MONGODB_URI);
  const indexes = await HostelVilla.collection.indexes().catch(error => error.code === 26 ? [] : Promise.reject(error));
  const legacyNameIndex = indexes.find(index => index.name === 'name_1' && index.unique);
  if (legacyNameIndex) await HostelVilla.collection.dropIndex(legacyNameIndex.name);

  if (process.env.HOSTEL_ASSIGNMENTS_FILE) {
    const assignments = JSON.parse(await readFile(process.env.HOSTEL_ASSIGNMENTS_FILE, 'utf8'));
    for (const [name, hostelType] of Object.entries(assignments.villas || {})) {
      if (!/^Villa [1-5]$/.test(name) || !['male', 'female'].includes(hostelType)) throw new Error(`Invalid explicit villa mapping for ${name}.`);
      const genderCategory = hostelType === 'male' ? 'boys' : 'girls';
      const wardenRegistrationCode = hostelType === 'male' ? 'M' : 'F';
      const existing = await HostelVilla.findOne({ name, hostelType }).lean();
      if (existing && existing.genderCategory !== genderCategory) throw new Error(`Configured gender conflicts with the explicit section for ${hostelType} ${name}; review it manually.`);
      if (!existing) {
        const result = await HostelVilla.updateOne({ name, hostelType: { $exists: false } }, { $set: { hostelType, genderCategory, wardenRegistrationCode } });
        if (!result.matchedCount && !await HostelVilla.exists({ name, hostelType })) throw new Error(`Legacy villa mapping not found for ${name}.`);
      }
    }
    for (const [roomId, hostelType] of Object.entries(assignments.rooms || {})) {
      if (!['male', 'female'].includes(hostelType)) throw new Error(`Invalid explicit hostelType for room ${roomId}.`);
      const result = await HostelRoom.updateOne({ roomId, hostelType: { $exists: false } }, { $set: { hostelType } });
      if (!result.matchedCount && !await HostelRoom.exists({ roomId, hostelType })) throw new Error(`Room mapping not found or conflicts for ${roomId}.`);
    }
    for (const [registrationNumber, assignment] of Object.entries(assignments.users || {})) {
      const hostelType = typeof assignment === 'string' ? assignment : assignment.hostelType;
      if (!['male', 'female'].includes(hostelType)) throw new Error(`Invalid explicit hostelType for user ${registrationNumber}.`);
      const user = await User.findOne({ registrationNumber: registrationNumber.trim().toUpperCase() });
      if (!user) throw new Error(`User mapping not found for ${registrationNumber}.`);
      if (user.role !== 'student' && user.role !== 'warden') throw new Error(`Only student and warden records can be mapped: ${registrationNumber}.`);
      if ((user.gender === 'Male' ? 'male' : user.gender === 'Female' ? 'female' : null) !== hostelType) throw new Error(`Mapped hostel conflicts with the recorded gender for ${registrationNumber}.`);
      const set = { hostelType };
      if (user.role === 'student' && user.studentRegistration?.preferredRoom) {
        const room = await HostelRoom.findOne({ roomId: user.studentRegistration.preferredRoom, hostelType });
        if (!room) throw new Error(`Map the student's preferred room to ${hostelType} before mapping ${registrationNumber}.`);
        set['studentRegistration.hostelType'] = hostelType;
      }
      if (user.role === 'warden') {
        const assignedVilla = typeof assignment === 'object' ? assignment.assignedVilla || user.assignedVilla : user.assignedVilla;
        if (!assignedVilla || !/^Villa [1-5]$/.test(assignedVilla)) throw new Error(`Provide assignedVilla for warden ${registrationNumber}.`);
        set.assignedVilla = assignedVilla;
        set.wardenVillaKey = `${hostelType}:${assignedVilla}`;
      }
      await User.updateOne({ _id: user._id }, { $set: set });
    }
    const activeAllocations = await Allocation.find({ status: 'Active' });
    for (const allocation of activeAllocations) {
      const [room, student] = await Promise.all([HostelRoom.findById(allocation.room), User.findById(allocation.student)]);
      if (room?.hostelType && student?.hostelType && room.hostelType === student.hostelType) {
        await Allocation.updateOne({ _id: allocation._id, status: 'Active' }, { $set: { hostelType: room.hostelType } });
      }
    }
  }

  // Initialize only indexes and missing canonical section records. No existing account,
  // villa, room, or allocation is assigned a guessed hostelType or deleted.
  await Promise.all([Hostel.init(), HostelVilla.init(), HostelRoom.init(), Allocation.init()]);
  await ensureRoomInventory();
  const studentBackfill = await backfillLegacyStudentHostels();
  const wardenBackfill = await backfillLegacyWardenHostels();
  await reconcileTypedRoomOccupancy();
  console.info('Hostel sections migrated.', { studentBackfill, wardenBackfill });
} finally {
  await mongoose.disconnect();
}
