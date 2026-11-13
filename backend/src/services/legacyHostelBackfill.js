import User from '../models/User.js';
import HostelVilla from '../models/HostelVilla.js';
import HostelRoom from '../models/HostelRoom.js';
import Allocation from '../models/Allocation.js';
import { configuredGenderForHostel, hostelTypeForGender, isHostelPolicyCompatible } from './hostelSections.js';

const roomConfigurationMatches = (legacy, typed) => Boolean(typed &&
  legacy.villa === typed.villa && legacy.building === typed.building &&
  legacy.floor === typed.floor && legacy.roomNumber === typed.roomNumber &&
  legacy.roomType === typed.roomType && legacy.capacity === typed.capacity &&
  legacy.annualRoomFee === typed.annualRoomFee);

async function mapLegacyRoomToSection(roomId, hostelType) {
  if (!roomId) return { room: null, remap: false };
  const source = await HostelRoom.findOne({ roomId }).lean();
  if (!source) return { error: 'missing-room' };
  if (source.hostelType) return source.hostelType === hostelType ? { room: source, remap: false } : { error: 'room-section-conflict' };
  const target = await HostelRoom.findOne({
    hostelType, villa: source.villa, building: source.building || '',
    floor: source.floor, roomNumber: source.roomNumber
  }).lean();
  if (!roomConfigurationMatches(source, target)) return { error: 'room-configuration-mismatch' };
  return { room: target, remap: true };
}

/** Backfill only when exact gender, section policy, and any saved room facts agree. */
export async function backfillLegacyStudentHostels() {
  const candidates = await User.find({ role: 'student', $or: [
    { hostelType: { $exists: false } }, { hostelType: null },
    { 'studentRegistration.hostelType': { $exists: false } }, { 'studentRegistration.hostelType': null }
  ] })
    .lean();
  const result = { scanned: candidates.length, backfilled: 0, skipped: 0, reasons: {} };
  const skip = reason => { result.skipped += 1; result.reasons[reason] = (result.reasons[reason] || 0) + 1; };

  for (const student of candidates) {
    const hostelType = hostelTypeForGender(student.gender);
    if (!hostelType) { skip('unsupported-gender'); continue; }
    if (student.hostelType && student.hostelType !== hostelType) { skip('user-section-conflict'); continue; }
    const registration = student.studentRegistration || {};
    if (registration.hostelType && registration.hostelType !== hostelType) { skip('registration-section-conflict'); continue; }
    const villas = registration.preferredVilla
      ? [await HostelVilla.findOne({ hostelType, name: registration.preferredVilla }).lean()]
      : await HostelVilla.find({ hostelType }).lean();
    if (!villas.length || villas.some(villa => !isHostelPolicyCompatible(villa, hostelType, student.gender))) { skip('villa-policy-not-confirmed'); continue; }

    const allocations = await Allocation.find({ student: student._id, status: 'Active' }).lean();
    if (allocations.length > 1) { skip('multiple-active-allocations'); continue; }
    let allocationRemap = null;
    if (allocations.length === 1) {
      const allocation = allocations[0];
      if (allocation.hostelType && allocation.hostelType !== hostelType) { skip('allocation-section-conflict'); continue; }
      const mapped = await mapLegacyRoomToSection(allocation.roomId, hostelType);
      if (mapped.error || !mapped.room || mapped.room.villa !== allocation.villa || !/^B[1-4]$/.test(allocation.bedNumber) || Number(allocation.bedNumber.slice(1)) > mapped.room.capacity) {
        skip(mapped.error || 'allocation-room-conflict'); continue;
      }
      if (mapped.remap && await Allocation.exists({ _id: { $ne: allocation._id }, roomId: mapped.room.roomId, bedNumber: allocation.bedNumber, status: 'Active' })) {
        skip('target-bed-already-allocated'); continue;
      }
      allocationRemap = { allocation, room: mapped.room, remap: mapped.remap };
    }

    let preferenceRemap = null, preferenceReviewReason = '';
    if (registration.preferredRoom) {
      const mapped = await mapLegacyRoomToSection(registration.preferredRoom, hostelType);
      if (mapped.error) preferenceReviewReason = 'Room unavailable — review required. The saved legacy room could not be safely matched to this hostel inventory.';
      else if (mapped.room && registration.preferredVilla && mapped.room.villa !== registration.preferredVilla) preferenceReviewReason = 'Room unavailable — review required. The saved room does not match the recorded preferred villa.';
      else if (mapped.remap) preferenceRemap = mapped.room.roomId;
    }

    if (allocationRemap?.remap) {
      const { allocation, room } = allocationRemap;
      await Allocation.updateOne({ _id: allocation._id, status: 'Active' }, { $set: {
        hostelType, room: room._id, roomId: room.roomId, villa: room.villa,
        building: room.building, floor: room.floor, roomNumber: room.roomNumber
      } });
    } else if (allocationRemap) {
      await Allocation.updateOne({ _id: allocationRemap.allocation._id, status: 'Active', hostelType: { $in: [null, hostelType] } }, { $set: { hostelType } });
    }

    const set = { hostelType, 'studentRegistration.hostelType': hostelType };
    if (preferenceRemap) set['studentRegistration.preferredRoom'] = preferenceRemap;
    if (preferenceReviewReason && ['Pending Approval', 'Approved'].includes(student.status)) {
      set.allocationReviewStatus = 'Review Required';
      set.allocationReviewReason = preferenceReviewReason;
    }
    const update = await User.updateOne({ _id: student._id, role: 'student', hostelType: { $in: [null, hostelType] }, 'studentRegistration.hostelType': { $in: [null, hostelType] } }, { $set: set });
    if (update.modifiedCount) result.backfilled += 1;
  }
  return result;
}

export async function backfillLegacyWardenHostels() {
  const candidates = await User.find({ role: 'warden', $or: [{ hostelType: { $exists: false } }, { hostelType: null }] })
    .select('gender assignedVilla registrationNumber')
    .lean();
  const result = { scanned: candidates.length, backfilled: 0, skipped: 0, reasons: {} };
  const skip = reason => { result.skipped += 1; result.reasons[reason] = (result.reasons[reason] || 0) + 1; };
  for (const warden of candidates) {
    const hostelType = hostelTypeForGender(warden.gender);
    if (!hostelType || !warden.assignedVilla) { skip('gender-or-villa-missing'); continue; }
    const match = warden.registrationNumber.match(/^SW\/([MF])\/V([1-5])\/\d{2}$/i);
    if (match && (match[1].toUpperCase() !== (hostelType === 'male' ? 'M' : 'F') || `Villa ${match[2]}` !== warden.assignedVilla)) {
      skip('warden-registration-conflict'); continue;
    }
    const villa = await HostelVilla.findOne({ hostelType, name: warden.assignedVilla }).lean();
    if (!isHostelPolicyCompatible(villa, hostelType, warden.gender)) { skip('villa-policy-not-confirmed'); continue; }
    const wardenVillaKey = `${hostelType}:${warden.assignedVilla}`;
    if (await User.exists({ role: 'warden', wardenVillaKey, _id: { $ne: warden._id } })) { skip('warden-position-already-assigned'); continue; }
    await User.updateOne({ _id: warden._id, role: 'warden', $or: [{ hostelType: { $exists: false } }, { hostelType: null }] }, { $set: { hostelType, wardenVillaKey } });
    result.backfilled += 1;
  }
  return result;
}
