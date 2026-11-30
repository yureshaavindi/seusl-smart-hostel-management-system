import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import HostelRoom from '../src/models/HostelRoom.js';
import Allocation from '../src/models/Allocation.js';
import AnnualFeeObligation from '../src/models/AnnualFeeObligation.js';
import FeePayment from '../src/models/FeePayment.js';
import DemoFeeTransaction from '../src/models/DemoFeeTransaction.js';
import MaintenanceComplaint from '../src/models/MaintenanceComplaint.js';
import ContactMessage from '../src/models/ContactMessage.js';
import AuditLog from '../src/models/AuditLog.js';
import PasswordResetRequest from '../src/models/PasswordResetRequest.js';
import HostelVilla from '../src/models/HostelVilla.js';
import WardenMessage from '../src/models/WardenMessage.js';
import PortalNotification from '../src/models/PortalNotification.js';
import WardenRoom from '../src/models/WardenRoom.js';
import Announcement from '../src/models/Announcement.js';
import { ensureRoomInventory } from '../src/services/roomInventory.js';
import { backfillLegacyStudentHostels } from '../src/services/legacyHostelBackfill.js';
import { configuredAcademicYear, syncAnnualFeeObligation } from '../src/services/annualFees.js';

test('approval atomically allocates rooms and keeps access scoped', { skip: !process.env.MONGODB_TEST_URI }, async () => {
  process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
  const testDatabaseName = `room_workflow_test_${crypto.randomBytes(8).toString('hex')}`;
  await mongoose.connect(process.env.MONGODB_TEST_URI, { dbName: testDatabaseName, serverSelectionTimeoutMS: 8000 });
  assert.equal(mongoose.connection.name, testDatabaseName);
  const suffix = crypto.randomBytes(5).toString('hex').toUpperCase();
  const academicYear = configuredAcademicYear();
  const serial = String(Date.now() % 1000).padStart(3, '0');
  const createdUsers = [];
  const createdComplaints = [];
  const createdContactMessages = [];
  const createdWardenMessages = [];
  const createdAnnouncements = [];
  const createdPasswordResetRequests = [];
  const resetAuditStartedAt = new Date();
  let testVilla, savedVilla, savedMaleVilla, room, maleRoom, reconciliationRoom, legacyRoom, legacyRequestRoom, server;
  const app = createApp();
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, { method = 'GET', body, cookie, headers = {} } = {}) {
    const response = await fetch(`${base}${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json(), cookie: (response.headers.getSetCookie?.() || []).find(value => value.startsWith('seusl_session='))?.split(';')[0] };
  }
  const startDemo = (cookie, amount, idempotencyKey = crypto.randomUUID()) => request('/student/fees/demo-transactions', {
    method: 'POST', cookie, headers: { 'Idempotency-Key': idempotencyKey }, body: { amount }
  });
  const completeDemo = (cookie, transactionId, outcome) => request(`/student/fees/demo-transactions/${encodeURIComponent(transactionId)}/complete`, {
    method: 'POST', cookie, body: { outcome }
  });
  async function pendingStudent({ name, index, gender = 'Female', preferredRoom }) {
    const user = await User.create({
      fullName: name, registrationNumber: `SEU/TS/26/ICT/${String((Number(serial) + index) % 1000).padStart(3, '0')}`,
      email: `workflow-${suffix}-${index}@example.test`, phone: '+94770000904', address: 'Temporary integration record', gender,
      role: 'student', status: 'Pending Approval', isActive: false, passwordHash: await bcrypt.hash(`Temp${suffix}${index}Aa!`, 12),
      hostelType: 'female', studentRegistration: { hostelType: 'female', preferredVilla: testVilla, preferredRoom }, allocationReviewStatus: 'Pending'
    });
    createdUsers.push(user._id);
    return user;
  }
  try {
    await ensureRoomInventory(); // Explicit fixture setup, never a GET side effect.
    const contactOptions = await request('/public/wardens/contact-options');
    assert.equal(contactOptions.status, 200);
    assert.ok(contactOptions.data.options.some(option => option.hostelType === 'female' && option.villa === 'Villa 1'));
    const seededWardenRooms = await WardenRoom.find({ active: true }).sort({ hostelType: 1, villa: 1 }).lean();
    assert.equal(seededWardenRooms.length, 10, 'every hostel section and villa has exactly one dedicated warden room');
    assert.equal(seededWardenRooms.find(item => item.hostelType === 'female' && item.villa === 'Villa 1')?.roomNumber, 'V1');
    const assignedFemaleVillaOneWarden = await User.findOne({
      role: 'warden', status: 'Approved', isActive: true, isRemoved: { $ne: true },
      hostelType: 'female', assignedVilla: 'Villa 1'
    }).select('_id').lean();
    assert.equal(
      String(seededWardenRooms.find(item => item.hostelType === 'female' && item.villa === 'Villa 1')?.warden || ''),
      String(assignedFemaleVillaOneWarden?._id || ''),
      'the existing approved Female Hostel Villa 1 warden is linked without creating a duplicate account'
    );
    assert.equal(await HostelRoom.countDocuments({ hostelType: 'female', villa: 'Villa 1' }), 200, 'staff rooms do not affect student-room capacity');
    assert.equal(await HostelRoom.countDocuments({ hostelType: 'female', villa: 'Villa 1', capacity: 4 }), 200, 'Villa 1 retains its 800 student beds');
    legacyRoom = await HostelRoom.create({ roomId: `LEGACY-${suffix}`, villa: 'Villa 1', building: '', floor: 1, roomNumber: '999', roomType: 'Quad', capacity: 4, annualRoomFee: 2000, occupiedBeds: 2 });
    const villaNames = ['Villa 1', 'Villa 2', 'Villa 3', 'Villa 4'];
    const wardenKeys = new Set((await User.find({ role: 'warden', wardenVillaKey: { $exists: true } }).select('+wardenVillaKey').lean()).map(user => user.wardenVillaKey));
    testVilla = villaNames.find(name => !wardenKeys.has(`female:${name}`) && !wardenKeys.has(`male:${name}`));
    assert.ok(testVilla, 'isolated test database needs a villa without an existing warden in either hostel');
    const villaNumber = testVilla.slice(-1);
    savedVilla = await HostelVilla.findOne({ hostelType: 'female', name: testVilla }).lean();
    await HostelVilla.updateOne({ hostelType: 'female', name: testVilla }, { $set: { hostelType: 'female', name: testVilla, genderCategory: 'girls', wardenRegistrationCode: 'F' } }, { upsert: true });
    savedMaleVilla = await HostelVilla.findOne({ hostelType: 'male', name: testVilla }).lean();
    await HostelVilla.updateOne({ hostelType: 'male', name: testVilla }, { $set: { hostelType: 'male', name: testVilla, genderCategory: 'boys', wardenRegistrationCode: 'M' } }, { upsert: true });
    await ensureRoomInventory();
    const preservedLegacyRoom = await HostelRoom.findById(legacyRoom.id).lean();
    assert.equal(preservedLegacyRoom.hostelType, undefined, 'inventory setup must not infer a section for legacy rooms');
    assert.equal(preservedLegacyRoom.occupiedBeds, 2, 'inventory setup must preserve legacy room occupancy');
    const typedFemaleRoom = await HostelRoom.findOne({ hostelType: 'female', villa: 'Villa 1', floor: 1, roomNumber: '001' }).lean();
    legacyRequestRoom = await HostelRoom.create({ roomId: 'V1-F1-R001', villa: typedFemaleRoom.villa, building: typedFemaleRoom.building, floor: typedFemaleRoom.floor, roomNumber: typedFemaleRoom.roomNumber, roomType: typedFemaleRoom.roomType, capacity: typedFemaleRoom.capacity, annualRoomFee: typedFemaleRoom.annualRoomFee, occupiedBeds: 0 });
    const legacyStudentPassword = `LegacyStudent${suffix}Aa!`;
    const backfillCandidate = await User.create({ fullName: 'Gender-mapped legacy student', registrationNumber: `LEGACY/MAP/${suffix}`, email: `legacy-map-${suffix}@example.test`, phone: '+94770000908', address: 'Temporary integration record', gender: 'Female', role: 'student', status: 'Pending Approval', isActive: false, passwordHash: await bcrypt.hash(legacyStudentPassword, 12), studentRegistration: { preferredVilla: 'Villa 1', preferredRoom: legacyRequestRoom.roomId } });
    createdUsers.push(backfillCandidate._id);
    const backfill = await backfillLegacyStudentHostels();
    assert.equal(backfill.backfilled, 1);
    const backfilledStudent = await User.findById(backfillCandidate.id);
    assert.equal(backfilledStudent.hostelType, 'female');
    assert.equal(backfilledStudent.studentRegistration.hostelType, 'female');
    assert.equal(backfilledStudent.studentRegistration.preferredRoom, typedFemaleRoom.roomId);
    assert.equal(backfilledStudent.status, 'Pending Approval');
    assert.equal(await Allocation.countDocuments({ student: backfilledStudent.id }), 0);
    room = await HostelRoom.findOne({ hostelType: 'female', villa: testVilla, roomType: 'Quad', occupiedBeds: 0 });
    assert.ok(room, 'test villa must have an empty four-bed room');

    const adminPassword = `Admin${suffix}Aa!`;
    const adminRecoveryKey = `AdminRecoveryKey-${suffix}-KeepPrivate-2026`;
    const admin = await User.create({ fullName: 'Workflow Test Administrator', registrationNumber: `TESTADMIN/${suffix}`, email: `testadmin-${suffix}@example.test`, phone: '+94770000901', address: 'Temporary integration record', role: 'admin', status: 'Approved', isActive: true, passwordHash: await bcrypt.hash(adminPassword, 12), adminRecoveryKeyHash: await bcrypt.hash(adminRecoveryKey, 12) });
    createdUsers.push(admin._id);
    const adminCredentialsBeforeStudentRecovery = await User.findById(admin._id).select('+passwordHash +tokenVersion').lean();
    const adminLogin = await request('/auth/login', { method: 'POST', body: { role: 'admin', registrationNumber: admin.registrationNumber, password: adminPassword } });
    assert.equal(adminLogin.status, 200);
    const contactSubmission = await request('/contact-messages', {
      method: 'POST',
      body: {
        fullName: 'Contact Workflow Sender',
        email: `contact-${suffix}@example.test`,
        subject: `Contact enquiry ${suffix}`,
        message: 'Please share information about the hostel application process.'
      }
    });
    assert.equal(contactSubmission.status, 201);
    assert.match(contactSubmission.data.message, /not been emailed/i);
    createdContactMessages.push(contactSubmission.data.contactMessage.id);
    const listedContactMessages = await request(`/admin/contact-messages?search=${encodeURIComponent(suffix)}`, { cookie: adminLogin.cookie });
    assert.equal(listedContactMessages.status, 200);
    assert.equal(listedContactMessages.data.messages.length, 1);
    const contactMessageId = listedContactMessages.data.messages[0]._id;
    const markContactRead = await request(`/admin/contact-messages/${contactMessageId}/status`, {
      method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Read' }
    });
    assert.equal(markContactRead.status, 200);
    assert.equal(markContactRead.data.message.status, 'Read');
    const resolveContactMessage = await request(`/admin/contact-messages/${contactMessageId}/status`, {
      method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Resolved' }
    });
    assert.equal(resolveContactMessage.status, 200);
    assert.equal(resolveContactMessage.data.message.status, 'Resolved');
    const legacyStudent = await User.create({ fullName: 'Unassigned Legacy Student', registrationNumber: `LEGACY/${suffix}`, email: `legacy-${suffix}@example.test`, phone: '+94770000907', address: 'Temporary integration record', gender: 'Female', role: 'student', status: 'Pending Approval', isActive: false, passwordHash: await bcrypt.hash(`Legacy${suffix}Aa!`, 12) });
    createdUsers.push(legacyStudent._id);
    const legacyReview = await request(`/admin/registrations/${legacyStudent.id}/review`, { method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Approved' } });
    assert.equal(legacyReview.status, 409);
    assert.equal(legacyReview.data.code, 'HOSTEL_ASSIGNMENT_REQUIRED');
    assert.equal((await User.findById(legacyStudent.id)).status, 'Pending Approval');

    let studentPassword = `Student${suffix}Aa!`;
    const studentRegistration = await request('/auth/register/student', { method: 'POST', body: {
      fullName: 'Automatic Allocation Student', registrationNumber: `SEU/IS/26/ICT/${serial}`, gender: 'Female', hostelType: 'female',
      preferredVilla: testVilla, preferredRoom: room.roomId, phone: '+94770000902', address: 'Temporary integration record',
      email: `student-${suffix}@gmail.com`, password: studentPassword, confirmPassword: studentPassword, rulesAccepted: true
    } });
    assert.equal(studentRegistration.status, 201);
    const student = await User.findOne({ registrationNumber: `SEU/IS/26/ICT/${serial}` });
    createdUsers.push(student._id);
    assert.equal(student.recoveryPinHash, undefined, 'new accounts do not require or store a recovery PIN');
    assert.equal(student.status, 'Pending Approval');
    assert.equal(await Allocation.countDocuments({ student: student._id, status: 'Active' }), 0);
    const preferenceUpdate = await request('/auth/registration/preference', { method: 'POST', body: {
      registrationNumber: student.registrationNumber, password: studentPassword, hostelType: 'female', preferredVilla: testVilla, preferredRoom: room.roomId
    } });
    assert.equal(preferenceUpdate.status, 200);
    assert.equal((await User.findById(student.id)).status, 'Pending Approval');
    const pendingRegistrations = await request('/admin/registrations?role=student&status=Pending%20Approval&hostelType=female', { cookie: adminLogin.cookie });
    assert.equal(pendingRegistrations.status, 200);
    assert.ok(pendingRegistrations.data.registrations.some(value => value._id === student.id));
    assert.equal(pendingRegistrations.data.registrations.find(value => value._id === student.id).studentRegistration.preferredRoom, room.roomId);

    const review = id => request(`/admin/registrations/${id}/review`, { method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Approved' } });
    const approved = await review(student.id);
    assert.equal(approved.status, 200);
    assert.equal(approved.data.allocation.roomId, room.roomId);
    assert.equal(approved.data.allocation.bedNumber, 'B1');
    const approvalAudit = await AuditLog.findOne({ target: student._id, action: 'registration-approved' }).lean();
    assert.ok(approvalAudit, 'approval writes an audit log entry');
    assert.equal(approvalAudit.metadata.roomId, room.roomId);
    assert.equal(approvalAudit.metadata.bedNumber, 'B1');
    let feeObligation = await AnnualFeeObligation.findOne({ student: student._id, academicYear }).lean();
    assert.ok(feeObligation, 'approval creates the configured academic-year fee obligation');
    assert.equal(feeObligation.annualRoomFee, room.annualRoomFee);
    assert.equal(feeObligation.standardCapacity, room.capacity);
    assert.equal(feeObligation.annualStudentFee, 500);
    assert.equal(await AnnualFeeObligation.countDocuments({ student: student._id, academicYear }), 1);
    const savedAllocation = await Allocation.findOne({ student: student._id, status: 'Active' }).lean();
    const repeatedFeeSync = await syncAnnualFeeObligation({ student, allocation: savedAllocation, room, academicYear });
    assert.equal(repeatedFeeSync.created, false);
    assert.equal(String(repeatedFeeSync.obligation._id), String(feeObligation._id));
    assert.equal(await AnnualFeeObligation.countDocuments({ student: student._id, academicYear }), 1, 'repeated sync does not create a duplicate obligation');
    assert.equal((await User.findById(student.id)).status, 'Approved');
    assert.equal((await User.findById(student.id)).isActive, true);
    assert.equal((await HostelRoom.findById(room.id)).occupiedBeds, 1);
    assert.equal((await Allocation.countDocuments({ student: student.id, status: 'Active' })), 1);
    assert.equal((await review(student.id)).status, 409, 'a repeated approval cannot create a second allocation');

    const activeStudentLogin = await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: student.registrationNumber, password: studentPassword } });
    assert.equal(activeStudentLogin.status, 200);
    let changedStudentPassword = `ChangedStudent${suffix}Bb!`;
    const unknownAccountRequest = await request('/auth/password-reset-requests', { method: 'POST', body: {
      role: 'student', registrationNumber: `SEU/UNKNOWN/${suffix}`, newPassword: changedStudentPassword, confirmPassword: changedStudentPassword
    } });
    const studentResetRequest = await request('/auth/password-reset-requests', { method: 'POST', body: {
      role: 'student', registrationNumber: student.registrationNumber, newPassword: changedStudentPassword, confirmPassword: changedStudentPassword
    } });
    assert.equal(studentResetRequest.status, 202);
    assert.equal(studentResetRequest.data.message, unknownAccountRequest.data.message, 'public response does not reveal whether the account exists');
    changedStudentPassword = `LatestStudent${suffix}Cc!`;
    const duplicateStudentRequest = await request('/auth/password-reset-requests', { method: 'POST', body: {
      role: 'student', registrationNumber: student.registrationNumber, newPassword: changedStudentPassword, confirmPassword: changedStudentPassword
    } });
    assert.equal(duplicateStudentRequest.status, 202);
    const storedStudentResetRequest = await PasswordResetRequest.findOne({ user: student._id, status: 'Pending' }).select('+pendingPasswordHash');
    createdPasswordResetRequests.push(storedStudentResetRequest._id);
    assert.equal(await bcrypt.compare(changedStudentPassword, storedStudentResetRequest.pendingPasswordHash), true, 'only a bcrypt hash of the pending password is stored');
    const adminRequests = await request('/admin/password-reset-requests', { cookie: adminLogin.cookie });
    assert.equal(adminRequests.status, 200);
    const safeStudentRequest = adminRequests.data.requests.find(item => item._id === String(storedStudentResetRequest._id));
    assert.ok(safeStudentRequest);
    assert.equal(JSON.stringify(safeStudentRequest).includes('pendingPasswordHash'), false, 'admin list does not expose pending password hashes');
    const approveStudentRequest = await request(`/admin/password-reset-requests/${storedStudentResetRequest.id}`, {
      method: 'PATCH', cookie: adminLogin.cookie, body: { expectedUpdatedAt: storedStudentResetRequest.updatedAt.toISOString(), decision: 'Approved', verificationNote: 'Verified in person using student ID.' }
    });
    assert.equal(approveStudentRequest.status, 200);
    assert.equal((await request(`/student/dashboard`, { cookie: activeStudentLogin.cookie })).status, 401, 'administrator approval invalidates existing student sessions');
    assert.equal((await request(`/admin/password-reset-requests/${storedStudentResetRequest.id}`, {
      method: 'PATCH', cookie: adminLogin.cookie, body: { expectedUpdatedAt: storedStudentResetRequest.updatedAt.toISOString(), decision: 'Approved', verificationNote: 'Repeated approval attempt.' }
    })).status, 409, 'an approved request cannot be reused');
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: student.registrationNumber, password: studentPassword } })).status, 401, 'old student password no longer works');
    studentPassword = changedStudentPassword;
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: student.registrationNumber, password: studentPassword } })).status, 200, 'new student password works');
    const rejectedPassword = `RejectedStudent${suffix}Dd!`;
    assert.equal((await request('/auth/password-reset-requests', { method: 'POST', body: {
      role: 'student', registrationNumber: student.registrationNumber, newPassword: rejectedPassword, confirmPassword: rejectedPassword
    } })).status, 202);
    const rejectedStudentRequest = await PasswordResetRequest.findOne({ user: student._id, status: 'Pending' }).select('+pendingPasswordHash');
    createdPasswordResetRequests.push(rejectedStudentRequest._id);
    assert.equal((await request(`/admin/password-reset-requests/${rejectedStudentRequest.id}`, {
      method: 'PATCH', cookie: adminLogin.cookie, body: { expectedUpdatedAt: rejectedStudentRequest.updatedAt.toISOString(), decision: 'Rejected', verificationNote: 'Identity could not be verified.' }
    })).status, 200);
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: student.registrationNumber, password: studentPassword } })).status, 200, 'rejecting a request leaves the current password unchanged');
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: student.registrationNumber, password: rejectedPassword } })).status, 401, 'a rejected password is never activated');
    const adminCredentialsAfterStudentRecovery = await User.findById(admin._id).select('+passwordHash +tokenVersion').lean();
    assert.equal(adminCredentialsAfterStudentRecovery.passwordHash, adminCredentialsBeforeStudentRecovery.passwordHash, 'student recovery leaves other users\' password hashes unchanged');
    assert.equal(adminCredentialsAfterStudentRecovery.tokenVersion, adminCredentialsBeforeStudentRecovery.tokenVersion, 'student recovery leaves other users\' sessions unchanged');
    let wardenPassword = `Warden${suffix}Aa!`;
    const wardenReg = `SW/F/V${villaNumber}/${serial.slice(-2)}`;
    const wardenRegistration = await request('/auth/register/warden', { method: 'POST', body: { fullName: 'Workflow Test Warden', registrationNumber: wardenReg, gender: 'Female', hostelType: 'female', assignedVilla: testVilla, phone: '+94770000903', address: 'Temporary integration record', email: `warden-${suffix}@example.test`, password: wardenPassword, confirmPassword: wardenPassword } });
    assert.equal(wardenRegistration.status, 201);
    const warden = await User.findOne({ registrationNumber: wardenReg });
    createdUsers.push(warden._id);
    assert.equal((await review(warden.id)).status, 200);
    let wardenLogin = await request('/auth/login', { method: 'POST', body: { role: 'warden', registrationNumber: wardenReg, password: wardenPassword } });
    assert.equal(wardenLogin.status, 200);
    const changedWardenPassword = `ChangedWarden${suffix}Bb!`;
    const wardenResetRequest = await request('/auth/password-reset-requests', { method: 'POST', body: {
      role: 'warden', registrationNumber: wardenReg, newPassword: changedWardenPassword, confirmPassword: changedWardenPassword
    } });
    assert.equal(wardenResetRequest.status, 202);
    const storedWardenResetRequest = await PasswordResetRequest.findOne({ user: warden._id, status: 'Pending' }).select('+pendingPasswordHash');
    createdPasswordResetRequests.push(storedWardenResetRequest._id);
    assert.equal(await bcrypt.compare(changedWardenPassword, storedWardenResetRequest.pendingPasswordHash), true);
    const wardenResetApproval = await request(`/admin/password-reset-requests/${storedWardenResetRequest.id}`, {
      method: 'PATCH', cookie: adminLogin.cookie, body: { expectedUpdatedAt: storedWardenResetRequest.updatedAt.toISOString(), decision: 'Approved', verificationNote: 'Verified by university staff record.' }
    });
    assert.equal(wardenResetApproval.status, 200);
    assert.equal((await request('/warden/rooms', { cookie: wardenLogin.cookie })).status, 401, 'warden password approval invalidates existing sessions');
    assert.equal((await request(`/admin/password-reset-requests/${storedWardenResetRequest.id}`, {
      method: 'PATCH', cookie: adminLogin.cookie, body: { expectedUpdatedAt: storedWardenResetRequest.updatedAt.toISOString(), decision: 'Approved', verificationNote: 'Attempt to reuse this request.' }
    })).status, 409, 'warden reset request is single-use');
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'warden', registrationNumber: wardenReg, password: wardenPassword } })).status, 401, 'old warden password no longer works');
    wardenPassword = changedWardenPassword;
    wardenLogin = await request('/auth/login', { method: 'POST', body: { role: 'warden', registrationNumber: wardenReg, password: wardenPassword } });
    assert.equal(wardenLogin.status, 200, 'new warden password works');
    const wardenContactPath = `/public/wardens/contact?hostelType=female&villa=${villaNumber}`;
    const hiddenWardenContact = await request(wardenContactPath);
    assert.equal(hiddenWardenContact.status, 200);
    assert.equal(hiddenWardenContact.data.warden, null, 'warden phone is not public until approved for display');
    const wardenEditBody = { phone: '+94770000123', hostelType: 'female', assignedVilla: testVilla, publicPhoneApproved: true };
    const savedWardenSettings = await request(`/admin/users/${warden.id}/warden-contact`, { method: 'PATCH', cookie: adminLogin.cookie, body: wardenEditBody });
    assert.equal(savedWardenSettings.status, 200);
    const visibleWardenContact = await request(wardenContactPath);
    assert.equal(visibleWardenContact.status, 200);
    assert.deepEqual(Object.keys(visibleWardenContact.data.warden).sort(), ['fullName', 'hostelType', 'phone', 'roomNumber', 'villa']);
    assert.equal(visibleWardenContact.data.warden.fullName, warden.fullName);
    assert.equal(visibleWardenContact.data.warden.phone, wardenEditBody.phone);
    assert.equal(visibleWardenContact.data.warden.villa, testVilla);
    assert.equal(visibleWardenContact.data.warden.roomNumber, `V${villaNumber}`);
    const assignedWardenRoom = await WardenRoom.findOne({ hostelType: 'female', villa: testVilla, warden: warden._id, active: true }).lean();
    assert.equal(assignedWardenRoom.roomNumber, `V${villaNumber}`);
    assert.equal((await request(`/admin/users/${warden.id}/warden-contact`, { method: 'PATCH', cookie: wardenLogin.cookie, body: wardenEditBody })).status, 403);
    const updatedWardenPhone = '+94770000124';
    const changedWardenSettings = await request(`/admin/users/${warden.id}/warden-contact`, { method: 'PATCH', cookie: adminLogin.cookie, body: { ...wardenEditBody, phone: updatedWardenPhone } });
    assert.equal(changedWardenSettings.status, 200);
    assert.equal((await request(wardenContactPath)).data.warden.phone, updatedWardenPhone);
    const disabledWardenContact = await request(`/admin/users/${warden.id}/warden-contact`, { method: 'PATCH', cookie: adminLogin.cookie, body: { ...wardenEditBody, phone: updatedWardenPhone, publicPhoneApproved: false } });
    assert.equal(disabledWardenContact.status, 200);
    assert.equal((await request(wardenContactPath)).data.warden, null, 'disabling public phone display hides the warden contact');
    const emptyWardenContact = await request(`/public/wardens/contact?hostelType=male&villa=${villaNumber}`);
    assert.equal(emptyWardenContact.status, 200);
    assert.equal(emptyWardenContact.data.warden, null, 'the other hostel section does not expose a warden assigned to this villa');
    await request(`/admin/users/${warden.id}/warden-contact`, { method: 'PATCH', cookie: adminLogin.cookie, body: wardenEditBody });
    const messageStudentLogin = await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: student.registrationNumber, password: studentPassword } });
    assert.equal(messageStudentLogin.status, 200);
    const studentMessage = await request('/student/messages', {
      method: 'POST', cookie: messageStudentLogin.cookie,
      body: { subject: 'Room maintenance question', message: 'Could you please check the light in my room?' }
    });
    assert.equal(studentMessage.status, 201);
    createdWardenMessages.push(studentMessage.data.conversation._id);
    const wardenNotifications = await request('/notifications', { cookie: wardenLogin.cookie });
    const newMessageNotification = wardenNotifications.data.notifications.find(item => item.messageId === studentMessage.data.conversation._id);
    assert.ok(newMessageNotification);
    assert.equal(newMessageNotification.kind, 'student-warden-message');
    assert.equal(wardenNotifications.data.unreadCount, 1);
    const wardenInbox = await request('/warden/messages', { cookie: wardenLogin.cookie });
    const receivedConversation = wardenInbox.data.conversations.find(item => item._id === studentMessage.data.conversation._id);
    assert.ok(receivedConversation);
    assert.equal(receivedConversation.student.fullName, student.fullName);
    assert.equal(receivedConversation.student.registrationNumber, student.registrationNumber);
    assert.equal(receivedConversation.student.phone, student.phone);
    assert.equal(receivedConversation.student.roomId, room.roomId);
    assert.equal((await WardenMessage.findById(studentMessage.data.conversation._id)).status, 'New', 'opening the inbox does not silently mark every message as read');
    const markMessageRead = await request(`/warden/messages/${studentMessage.data.conversation._id}/read`, {
      method: 'PATCH', cookie: wardenLogin.cookie
    });
    assert.equal(markMessageRead.status, 200);
    assert.equal((await WardenMessage.findById(studentMessage.data.conversation._id)).status, 'Read');
    const anotherWardenCannotReadNotification = await request(`/notifications/${newMessageNotification.id}/read`, {
      method: 'PATCH', cookie: maleWardenLogin.cookie
    });
    assert.equal(anotherWardenCannotReadNotification.status, 404, 'a notification cannot be read from another account');
    const markedMessageNotification = await request(`/notifications/${newMessageNotification.id}/read`, {
      method: 'PATCH', cookie: wardenLogin.cookie
    });
    assert.equal(markedMessageNotification.status, 200, 'reading a notification is safe to repeat and remains recipient-scoped');
    assert.ok(markedMessageNotification.data.notification.readAt);
    const repeatedMessageNotificationRead = await request(`/notifications/${newMessageNotification.id}/read`, {
      method: 'PATCH', cookie: wardenLogin.cookie
    });
    assert.equal(repeatedMessageNotificationRead.status, 200);
    assert.equal(repeatedMessageNotificationRead.data.notification.readAt, markedMessageNotification.data.notification.readAt, 'repeated reads preserve the original read timestamp');
    const readWardenNotifications = await request('/notifications', { cookie: wardenLogin.cookie });
    assert.equal(readWardenNotifications.data.unreadCount, 0);
    assert.ok(readWardenNotifications.data.notifications.find(item => item.id === newMessageNotification.id).readAt, 'read state is persisted across notification refresh');
    const reply = await request(`/warden/messages/${studentMessage.data.conversation._id}/replies`, {
      method: 'POST', cookie: wardenLogin.cookie, body: { message: 'I will arrange a check today.' }
    });
    assert.equal(reply.status, 200);
    assert.equal((await WardenMessage.findById(studentMessage.data.conversation._id)).status, 'Replied');
    const studentNotifications = await request('/notifications', { cookie: messageStudentLogin.cookie });
    assert.ok(studentNotifications.data.notifications.some(item => item.messageId === studentMessage.data.conversation._id && item.kind === 'warden-message-reply'));
    assert.equal(studentNotifications.data.unreadCount, 1);
    const studentRead = await request(`/student/messages/${studentMessage.data.conversation._id}/read`, {
      method: 'PATCH', cookie: messageStudentLogin.cookie
    });
    assert.equal(studentRead.status, 200);
    assert.equal((await request('/notifications', { cookie: messageStudentLogin.cookie })).data.unreadCount, 0);
    const studentInbox = await request('/student/messages', { cookie: messageStudentLogin.cookie });
    assert.ok(studentInbox.data.conversations.some(item => item.messages.some(entry => entry.text === 'I will arrange a check today.')));
    assert.equal(studentInbox.data.assignment.hostelType, 'female');
    assert.equal(studentInbox.data.assignment.villa, testVilla);
    assert.equal(studentInbox.data.assignment.warden.fullName, warden.fullName);
    assert.equal(studentInbox.data.assignment.warden.phone, updatedWardenPhone);
    assert.equal(studentInbox.data.assignment.warden.roomNumber, `V${villaNumber}`);
    assert.ok((await WardenMessage.findById(studentMessage.data.conversation._id)).studentReadAt);
    const newNotificationCount = await PortalNotification.countDocuments({ message: studentMessage.data.conversation._id });
    assert.equal(newNotificationCount, 2, 'the student and warden notifications are persisted');
    const wardenRooms = await request('/warden/rooms', { cookie: wardenLogin.cookie });
    assert.equal(wardenRooms.data.hostelType, 'female');
    assert.ok(wardenRooms.data.rooms.every(value => value.hostelType === 'female' && value.villa === testVilla));

    maleRoom = await HostelRoom.findOne({ hostelType: 'male', villa: testVilla, roomType: 'Quad', occupiedBeds: 0 });
    assert.ok(maleRoom);
    const maleStudentPassword = `MaleStudent${suffix}Aa!`;
    const maleSerial = String((Number(serial) + 1) % 1000).padStart(3, '0');
    const maleRegistration = await request('/auth/register/student', { method: 'POST', body: {
      fullName: 'Male Hostel Student', registrationNumber: `SEU/IS/26/ICT/${maleSerial}`, gender: 'Male', hostelType: 'male',
      preferredVilla: testVilla, preferredRoom: maleRoom.roomId, phone: '+94770000905', address: 'Temporary integration record',
      email: `male-student-${suffix}@gmail.com`, password: maleStudentPassword, confirmPassword: maleStudentPassword, rulesAccepted: true
    } });
    assert.equal(maleRegistration.status, 201);
    const maleStudent = await User.findOne({ registrationNumber: `SEU/IS/26/ICT/${maleSerial}` });
    createdUsers.push(maleStudent._id);
    const maleApproved = await review(maleStudent.id);
    assert.equal(maleApproved.status, 200);
    assert.equal(maleApproved.data.allocation.hostelType, 'male');
    assert.equal((await Allocation.findOne({ student: maleStudent.id, status: 'Active' })).hostelType, 'male');

    const maleWardenReg = `SW/M/V${villaNumber}/${String((Number(serial.slice(-2)) + 1) % 100).padStart(2, '0')}`;
    const maleWardenPassword = `MaleWarden${suffix}Aa!`;
    const maleWardenRegistration = await request('/auth/register/warden', { method: 'POST', body: { fullName: 'Male Workflow Warden', registrationNumber: maleWardenReg, gender: 'Male', hostelType: 'male', assignedVilla: testVilla, phone: '+94770000906', address: 'Temporary integration record', email: `male-warden-${suffix}@example.test`, password: maleWardenPassword, confirmPassword: maleWardenPassword } });
    assert.equal(maleWardenRegistration.status, 201);
    const maleWarden = await User.findOne({ registrationNumber: maleWardenReg });
    createdUsers.push(maleWarden._id);
    assert.equal((await review(maleWarden.id)).status, 200);
    const maleWardenLogin = await request('/auth/login', { method: 'POST', body: { role: 'warden', registrationNumber: maleWardenReg, password: maleWardenPassword } });
    assert.equal(maleWardenLogin.status, 200);
    assert.equal((await request('/warden/messages', { cookie: maleWardenLogin.cookie })).data.conversations.some(item => item._id === studentMessage.data.conversation._id), false);
    assert.equal((await request(`/warden/messages/${studentMessage.data.conversation._id}/read`, { method: 'PATCH', cookie: maleWardenLogin.cookie })).status, 404);
    assert.equal((await request(`/warden/messages/${studentMessage.data.conversation._id}/replies`, { method: 'POST', cookie: maleWardenLogin.cookie, body: { message: 'Unauthorized reply' } })).status, 404);
    const maleStudentLogin = await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: maleStudent.registrationNumber, password: maleStudentPassword } });
    assert.equal(maleStudentLogin.status, 200);
    assert.equal((await request('/student/messages', { cookie: maleStudentLogin.cookie })).data.conversations.length, 0);
    assert.equal((await request(`/student/messages/${studentMessage.data.conversation._id}/read`, { method: 'PATCH', cookie: maleStudentLogin.cookie })).status, 404);
    const maleWardenDashboard = await request('/warden/students', { cookie: maleWardenLogin.cookie });
    assert.equal(maleWardenDashboard.data.hostelType, 'male');
    assert.ok(maleWardenDashboard.data.allocated.every(value => value.hostelType === 'male'));
    const femaleWardenCannotCollectMaleFee = await request('/warden/fees/payments', {
      method: 'POST', cookie: wardenLogin.cookie, headers: { 'Idempotency-Key': crypto.randomUUID() }, body: {
        obligationId: (await AnnualFeeObligation.findOne({ student: maleStudent._id, academicYear })).id,
        amount: 1, paymentDate: '2026-11-07'
      }
    });
    assert.equal(femaleWardenCannotCollectMaleFee.status, 404);

    const cohort = [];
    for (let index = 0; index < 4; index += 1) cohort.push(await pendingStudent({ name: `Last-bed student ${index}`, index: index + 10, preferredRoom: room.roomId }));
    assert.equal((await review(cohort[0].id)).status, 200);
    assert.equal((await review(cohort[1].id)).status, 200);
    assert.equal((await HostelRoom.findById(room.id)).occupiedBeds, 3);
    const lastBedRace = await Promise.all([review(cohort[2].id), review(cohort[3].id)]);
    assert.deepEqual(lastBedRace.map(result => result.status).sort(), [200, 409]);
    const raceLoser = lastBedRace[0].status === 409 ? cohort[2] : cohort[3];
    const stillPending = await User.findById(raceLoser.id);
    assert.equal(stillPending.status, 'Pending Approval');
    assert.equal(stillPending.isActive, false);
    assert.equal(stillPending.allocationReviewStatus, 'Review Required');
    assert.match(stillPending.allocationReviewReason, /Room unavailable — review required/);
    assert.equal(await Allocation.countDocuments({ roomId: room.roomId, status: 'Active' }), 4);

    const cleanCashObligation = await AnnualFeeObligation.findOne({ student: cohort[0]._id, academicYear });
    const cleanCashIdempotencyKey = crypto.randomUUID();
    const cleanCashPayment = await request('/warden/fees/payments', {
      method: 'POST', cookie: wardenLogin.cookie, headers: { 'Idempotency-Key': cleanCashIdempotencyKey },
      body: { obligationId: cleanCashObligation.id, amount: 500, paymentDate: '2026-11-07' }
    });
    assert.equal(cleanCashPayment.status, 201);
    assert.equal(cleanCashPayment.data.payment.amount, 500);
    assert.match(cleanCashPayment.data.payment.receiptNumber, /^CASH-[0-9A-F-]{36}$/);
    const cleanCashStudentLogin = await request('/auth/login', {
      method: 'POST',
      body: { role: 'student', registrationNumber: cohort[0].registrationNumber, password: `Temp${suffix}10Aa!` }
    });
    assert.equal(cleanCashStudentLogin.status, 200);
    const cleanCashStudentFees = await request('/student/fees', { cookie: cleanCashStudentLogin.cookie });
    const cleanCashStudentObligation = cleanCashStudentFees.data.obligations.find(item => item.academicYear === academicYear);
    assert.equal(cleanCashStudentObligation.annualStudentFee, 500);
    assert.equal(cleanCashStudentObligation.verifiedPaidAmount, 500);
    assert.equal(cleanCashStudentObligation.outstandingAmount, 0);
    assert.equal(cleanCashStudentObligation.paymentStatus, 'Paid');
    assert.ok(cleanCashStudentFees.data.payments.some(item => item._id === cleanCashPayment.data.payment._id));
    const cleanCashReplay = await request('/warden/fees/payments', {
      method: 'POST', cookie: wardenLogin.cookie, headers: { 'Idempotency-Key': cleanCashIdempotencyKey },
      body: { obligationId: cleanCashObligation.id, amount: 500, paymentDate: '2026-11-07' }
    });
    assert.equal(cleanCashReplay.data.replayed, true);
    assert.equal(cleanCashReplay.data.payment._id, cleanCashPayment.data.payment._id);
    const cleanCashAdminFees = await request(`/admin/fees?hostelType=female&villa=${encodeURIComponent(testVilla)}&paymentStatus=Paid`, { cookie: adminLogin.cookie });
    assert.ok(cleanCashAdminFees.data.obligations.some(item => item._id === cleanCashObligation.id));
    assert.ok(cleanCashAdminFees.data.payments.some(item => item._id === cleanCashPayment.data.payment._id));
    assert.ok((await request('/warden/fees', { cookie: wardenLogin.cookie })).data.payments.some(item => item._id === cleanCashPayment.data.payment._id));

    const fullRoomRequest = await pendingStudent({ name: 'Full room request', index: 20, preferredRoom: room.roomId });
    const fullReview = await review(fullRoomRequest.id);
    assert.equal(fullReview.status, 409);
    assert.match(fullReview.data.message, /Room unavailable — review required/);
    assert.equal((await User.findById(fullRoomRequest.id)).status, 'Pending Approval');
    const fullPreferenceUpdate = await request('/auth/registration/preference', { method: 'POST', body: {
      registrationNumber: fullRoomRequest.registrationNumber, password: `Temp${suffix}20Aa!`, hostelType: 'female', preferredVilla: testVilla, preferredRoom: room.roomId
    } });
    assert.equal(fullPreferenceUpdate.status, 409);
    assert.equal(fullPreferenceUpdate.data.code, 'ROOM_UNAVAILABLE');

    const incompatible = await pendingStudent({ name: 'Gender mismatch request', index: 21, gender: 'Male', hostelType: 'female', preferredRoom: room.roomId });
    const incompatibleReview = await review(incompatible.id);
    assert.equal(incompatibleReview.status, 409);
    assert.match(incompatibleReview.data.message, /gender/i);
    assert.equal((await User.findById(incompatible.id)).status, 'Pending Approval');
    assert.equal(await Allocation.countDocuments({ student: incompatible.id, status: 'Active' }), 0);

    const rejected = await pendingStudent({ name: 'Rejected workflow request', index: 22, preferredRoom: room.roomId });
    assert.equal((await request(`/admin/registrations/${rejected.id}/review`, { method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Rejected', rejectionReason: 'Test rejection' } })).status, 200);
    assert.equal((await User.findById(rejected.id)).status, 'Rejected');
    assert.equal(await Allocation.countDocuments({ student: rejected.id, status: 'Active' }), 0);
    const reconsidered = await request(`/admin/registrations/${rejected.id}/reconsider`, { method: 'PATCH', cookie: adminLogin.cookie, body: {} });
    assert.equal(reconsidered.status, 200);
    assert.equal((await User.findById(rejected.id)).status, 'Pending Approval');
    assert.equal((await request(`/admin/registrations/${rejected.id}/reconsider`, { method: 'PATCH', cookie: adminLogin.cookie, body: {} })).status, 409, 'reconsideration is only valid once after rejection');
    assert.equal((await request(`/admin/registrations/${rejected.id}/review`, { method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Rejected', rejectionReason: 'Test rejection' } })).status, 200);

    const failingRoom = await HostelRoom.findOne({ hostelType: 'female', villa: testVilla, roomType: 'Quad', occupiedBeds: 0, roomId: { $ne: room.roomId } });
    assert.ok(failingRoom, 'test villa needs a second empty room for simulated database failure');
    const dbFailureStudent = await pendingStudent({ name: 'Database error workflow request', index: 23, preferredRoom: failingRoom.roomId });
    const originalRoomUpdate = HostelRoom.updateOne;
    HostelRoom.updateOne = async () => { throw new Error('Injected transaction write failure'); };
    let failedApproval;
    try { failedApproval = await review(dbFailureStudent.id); }
    finally { HostelRoom.updateOne = originalRoomUpdate; }
    assert.equal(failedApproval.status, 500);
    assert.ok(failedApproval.data.requestId, 'unexpected database errors should return a safe request ID for server-log correlation');
    assert.equal((await User.findById(dbFailureStudent.id)).status, 'Pending Approval');
    assert.equal(await Allocation.countDocuments({ student: dbFailureStudent.id, status: 'Active' }), 0);

    const studentLogin = await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: student.registrationNumber, password: studentPassword } });
    assert.equal(studentLogin.status, 200);
    assert.equal((await request('/admin/contact-messages', { cookie: studentLogin.cookie })).status, 403, 'students cannot view contact messages');
    assert.equal((await request(`/admin/contact-messages/${contactSubmission.data.contactMessage.id}`, { method: 'DELETE', cookie: studentLogin.cookie })).status, 403, 'students cannot delete contact messages');
    const deleteContactMessage = await request(`/admin/contact-messages/${contactSubmission.data.contactMessage.id}`, { method: 'DELETE', cookie: adminLogin.cookie });
    assert.equal(deleteContactMessage.status, 200);
    createdContactMessages.length = 0;
    assert.equal((await request('/admin/registrations', { cookie: studentLogin.cookie })).status, 403, 'students cannot access administrator registration pages');
    assert.equal((await request('/warden/students', { cookie: studentLogin.cookie })).status, 403, 'students cannot access warden student pages');
    const maleFeesBeforeDemo = await request('/student/fees', { cookie: maleStudentLogin.cookie });
    const maleObligation = maleFeesBeforeDemo.data.obligations.find(item => item.academicYear === academicYear);
    assert.equal(maleObligation.annualStudentFee, 500);
    const existingMalePayments = await FeePayment.countDocuments({ student: maleStudent._id });
    assert.equal((await startDemo(maleStudentLogin.cookie, 0)).status, 400);
    assert.equal((await startDemo(maleStudentLogin.cookie, -1)).status, 400);
    assert.equal((await startDemo(maleStudentLogin.cookie, 501)).status, 409);
    const demo500 = await request('/student/fees/demo-transactions', {
      method: 'POST',
      cookie: maleStudentLogin.cookie,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { amount: 500, studentId: student._id, status: 'Success', academicYear: '1900/1901', annualStudentFee: 1 }
    });
    assert.equal(demo500.status, 201);
    assert.equal(demo500.data.transaction.student, String(maleStudent._id));
    assert.equal(demo500.data.transaction.registrationNumber, maleStudent.registrationNumber);
    assert.equal(demo500.data.transaction.academicYear, academicYear);
    assert.equal(demo500.data.transaction.paymentMethod, 'demo_card');
    assert.equal(demo500.data.transaction.isDemo, true);
    assert.equal(demo500.data.transaction.status, 'Pending');
    const duplicateDemoRequest = await startDemo(maleStudentLogin.cookie, 500, demo500.data.transaction.idempotencyKey);
    assert.equal(duplicateDemoRequest.status, 200);
    assert.equal(duplicateDemoRequest.data.transaction.transactionId, demo500.data.transaction.transactionId);
    assert.equal((await startDemo(maleStudentLogin.cookie, 400, demo500.data.transaction.idempotencyKey)).status, 409);
    const unauthorizedDemoCompletion = await completeDemo(studentLogin.cookie, demo500.data.transaction.transactionId, 'Success');
    assert.equal(unauthorizedDemoCompletion.status, 404);
    const demo500Success = await completeDemo(maleStudentLogin.cookie, demo500.data.transaction.transactionId, 'Success');
    assert.equal(demo500Success.status, 200);
    assert.equal(demo500Success.data.transaction.status, 'Success');
    const demo500Replay = await completeDemo(maleStudentLogin.cookie, demo500.data.transaction.transactionId, 'Success');
    assert.equal(demo500Replay.data.replayed, true);
    assert.equal(await FeePayment.countDocuments({ student: maleStudent._id }), existingMalePayments, 'demo completion and replay must not create real receipts');
    let maleFeesAfterDemo = await request('/student/fees', { cookie: maleStudentLogin.cookie });
    let maleCurrentObligation = maleFeesAfterDemo.data.obligations.find(item => item.academicYear === academicYear);
    assert.equal(maleCurrentObligation.verifiedPaidAmount, 0);
    assert.equal(maleCurrentObligation.outstandingAmount, 500);
    assert.equal(maleCurrentObligation.paymentStatus, 'Unpaid');
    assert.ok(maleFeesAfterDemo.data.demoTransactions.some(item => item.transactionId === demo500.data.transaction.transactionId), 'refresh loads persisted demo history');
    const adminDemoQuery = new URLSearchParams({
      hostelType: 'male', villa: testVilla, student: maleStudent.registrationNumber,
      status: 'Success',
      from: new Date(demo500.data.transaction.createdAt).toISOString().slice(0, 10),
      to: new Date(demo500.data.transaction.createdAt).toISOString().slice(0, 10)
    });
    const adminDemoRecords = await request(`/admin/fees/demo-transactions?${adminDemoQuery}`, { cookie: adminLogin.cookie });
    assert.ok(adminDemoRecords.data.transactions.some(item => item.transactionId === demo500.data.transaction.transactionId));
    assert.equal(adminDemoRecords.data.transactions.every(item => item.hostelType === 'male' && item.villa === testVilla), true);
    assert.equal((await request('/admin/fees/demo-transactions', { cookie: wardenLogin.cookie })).status, 403);
    const maleWardenDemoRecords = await request('/warden/fees', { cookie: maleWardenLogin.cookie });
    assert.ok(maleWardenDemoRecords.data.demoTransactions.some(item => item.transactionId === demo500.data.transaction.transactionId));
    assert.ok(maleWardenDemoRecords.data.demoTransactions.every(item => item.hostelType === 'male' && item.villa === testVilla));
    assert.equal((await request('/admin/fees', { cookie: adminLogin.cookie })).data.payments.some(item =>
      item.receiptReference === demo500.data.transaction.transactionId
    ), false);
    const originalStudentPaymentIds = (await FeePayment.find({ student: student._id }).select('_id').lean()).map(payment => String(payment._id));
    const studentBeforeDemo = (await request('/student/fees', { cookie: studentLogin.cookie })).data.obligations.find(item => item.academicYear === academicYear);
    const finalBalanceDemo = await startDemo(studentLogin.cookie, 175);
    assert.equal(finalBalanceDemo.status, 201);
    assert.equal((await completeDemo(studentLogin.cookie, finalBalanceDemo.data.transaction.transactionId, 'Success')).data.transaction.status, 'Success');
    const preservedStudentPayments = await FeePayment.find({ student: student._id }).select('_id').lean();
    assert.ok(originalStudentPaymentIds.every(id => preservedStudentPayments.some(payment => String(payment._id) === id)), 'successful demo payment must retain all pre-existing receipt and cash records');
    const studentBalanceAfterDemo = await request('/student/fees', { cookie: studentLogin.cookie });
    const studentObligationAfterDemo = studentBalanceAfterDemo.data.obligations.find(item => item.academicYear === academicYear);
    assert.equal(studentObligationAfterDemo.verifiedPaidAmount, studentBeforeDemo.verifiedPaidAmount);
    assert.equal(studentObligationAfterDemo.outstandingAmount, studentBeforeDemo.outstandingAmount);

    const originalAcademicYearSetting = process.env.ACADEMIC_YEAR;
    const nextAcademicYearStart = Number(academicYear.slice(0, 4)) + 1;
    try {
      process.env.ACADEMIC_YEAR = `${nextAcademicYearStart}/${nextAcademicYearStart + 1}`;
      await request('/student/fees', { cookie: maleStudentLogin.cookie });
      const nextYearObligation = await AnnualFeeObligation.findOne({ student: maleStudent._id, academicYear: process.env.ACADEMIC_YEAR });
      const failedDemo = await startDemo(maleStudentLogin.cookie, 500);
      assert.equal(failedDemo.status, 201);
      assert.equal((await completeDemo(maleStudentLogin.cookie, failedDemo.data.transaction.transactionId, 'Failure')).data.transaction.status, 'Failed');
      assert.equal((await request('/student/fees', { cookie: maleStudentLogin.cookie })).data.obligations.find(item => item.academicYear === process.env.ACADEMIC_YEAR).outstandingAmount, 500);
      const cancelledDemo = await startDemo(maleStudentLogin.cookie, 500);
      assert.equal(cancelledDemo.status, 201);
      assert.equal((await completeDemo(maleStudentLogin.cookie, cancelledDemo.data.transaction.transactionId, 'Cancel')).data.transaction.status, 'Cancelled');
      assert.equal((await request('/student/fees', { cookie: maleStudentLogin.cookie })).data.obligations.find(item => item.academicYear === process.env.ACADEMIC_YEAR).outstandingAmount, 500);
      const partialDemo = await startDemo(maleStudentLogin.cookie, 200);
      assert.equal(partialDemo.status, 201);
      assert.equal((await completeDemo(maleStudentLogin.cookie, partialDemo.data.transaction.transactionId, 'Success')).data.transaction.status, 'Success');
      const partialFees = await request('/student/fees', { cookie: maleStudentLogin.cookie });
      const partialObligation = partialFees.data.obligations.find(item => item.academicYear === process.env.ACADEMIC_YEAR);
      assert.equal(partialObligation.verifiedPaidAmount, 0);
      assert.equal(partialObligation.outstandingAmount, 500);
      const remainingDemo = await startDemo(maleStudentLogin.cookie, 300);
      assert.equal(remainingDemo.status, 201);
      assert.equal((await completeDemo(maleStudentLogin.cookie, remainingDemo.data.transaction.transactionId, 'Success')).data.transaction.status, 'Success');
      const remainingFees = await request('/student/fees', { cookie: maleStudentLogin.cookie });
      const remainingObligation = remainingFees.data.obligations.find(item => item.academicYear === process.env.ACADEMIC_YEAR);
      assert.equal(remainingObligation.verifiedPaidAmount, 0);
      assert.equal(remainingObligation.outstandingAmount, 500);
      const successfulPaymentRecords = await FeePayment.countDocuments({ student: maleStudent._id, obligation: remainingObligation._id });
      assert.equal(successfulPaymentRecords, 0, 'no demo outcome adds real fee payment records');
      assert.equal(await FeePayment.countDocuments({ student: maleStudent._id, obligation: nextYearObligation._id, status: 'Verified' }), 0, 'previous-year demo outcomes do not overwrite or alter another academic-year payment history');
      const concurrentYearStart = nextAcademicYearStart + 1;
      process.env.ACADEMIC_YEAR = `${concurrentYearStart}/${concurrentYearStart + 1}`;
      await request('/student/fees', { cookie: maleStudentLogin.cookie });
      const simultaneousStarts = await Promise.all([
        startDemo(maleStudentLogin.cookie, 300),
        startDemo(maleStudentLogin.cookie, 300)
      ]);
      assert.deepEqual(simultaneousStarts.map(item => item.status).sort(), [201, 201]);
      const acceptedStart = simultaneousStarts.find(item => item.status === 201);
      const concurrentSuccess = await completeDemo(maleStudentLogin.cookie, acceptedStart.data.transaction.transactionId, 'Success');
      assert.equal(concurrentSuccess.data.transaction.status, 'Success');
      const concurrentFees = await request('/student/fees', { cookie: maleStudentLogin.cookie });
      const concurrentObligation = concurrentFees.data.obligations.find(item => item.academicYear === process.env.ACADEMIC_YEAR);
      assert.equal(concurrentObligation.verifiedPaidAmount, 0);
      assert.equal(concurrentObligation.outstandingAmount, 500);
      // Historical demo receipts and an open checkout must not block real collection.
      await FeePayment.create([
        { student: maleStudent._id, obligation: concurrentObligation._id, amount: 500, paymentMethod: 'Demo Card', status: 'Verified' },
        { student: maleStudent._id, obligation: concurrentObligation._id, amount: 500, paymentMethod: 'Demo Card', status: 'Pending Verification' }
      ]);
      const collectionBeforeCash = await request('/warden/fees', { cookie: maleWardenLogin.cookie });
      const collectible = collectionBeforeCash.data.obligations.find(item => item._id === concurrentObligation._id);
      assert.equal(collectible.verifiedPaidAmount, 0);
      assert.equal(collectible.collectibleAmount, 500);
      const receiptDuringDemo = await request('/student/fees/payments', {
        method: 'POST', cookie: maleStudentLogin.cookie,
        body: { amount: 125, receiptReference: `real-during-demo-${suffix}` }
      });
      assert.equal(receiptDuringDemo.status, 201);
      const verifyDuringDemo = await request(`/admin/fees/payments/${receiptDuringDemo.data.payment._id}/review`, {
        method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Verified' }
      });
      assert.equal(verifyDuringDemo.status, 200);
      const cashDuringDemo = await request('/warden/fees/payments', {
        method: 'POST', cookie: maleWardenLogin.cookie,
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { obligationId: concurrentObligation._id, amount: 375, paymentDate: '2026-11-07' }
      });
      assert.equal(cashDuringDemo.status, 201);
      const pendingStart = simultaneousStarts[1];
      const afterCashDemo = await completeDemo(maleStudentLogin.cookie, pendingStart.data.transaction.transactionId, 'Success');
      assert.equal(afterCashDemo.data.transaction.status, 'Failed');
      const afterCashFees = await request('/student/fees', { cookie: maleStudentLogin.cookie });
      const afterCashObligation = afterCashFees.data.obligations.find(item => item._id === concurrentObligation._id);
      assert.equal(afterCashObligation.verifiedPaidAmount, 500);
      assert.equal(afterCashObligation.outstandingAmount, 0);
      const adminAfterCash = await request(`/admin/fees?academicYear=${encodeURIComponent(process.env.ACADEMIC_YEAR)}&hostelType=male&villa=${encodeURIComponent(testVilla)}`, { cookie: adminLogin.cookie });
      assert.equal(adminAfterCash.data.totals.collected, 500);

    } finally {
      if (createdWardenMessages.length) await WardenMessage.deleteMany({ _id: { $in: createdWardenMessages } });
      if (createdWardenMessages.length) await PortalNotification.deleteMany({ message: { $in: createdWardenMessages } });
      if (originalAcademicYearSetting === undefined) delete process.env.ACADEMIC_YEAR;
      else process.env.ACADEMIC_YEAR = originalAcademicYearSetting;
    }
    const studentDashboard = await request('/student/dashboard', { cookie: studentLogin.cookie });
    assert.equal(studentDashboard.data.allocation.roomId, room.roomId);
    assert.equal(studentDashboard.data.allocation.bedNumber, 'B1');
    assert.equal(studentDashboard.data.annualPaymentAmount, room.annualRoomFee / room.capacity);
    const studentFees = await request('/student/fees', { cookie: studentLogin.cookie });
    assert.equal(studentFees.status, 200);
    assert.equal(studentFees.data.obligations.find(item => item.academicYear === academicYear).annualStudentFee, 500);
    const paymentSubmission = await request('/student/fees/payments', { method: 'POST', cookie: studentLogin.cookie, body: { amount: 125, receiptReference: `workflow-${suffix}-receipt` } });
    assert.equal(paymentSubmission.status, 201);
    const adminFeeRecords = await request('/admin/fees', { cookie: adminLogin.cookie });
    assert.equal(adminFeeRecords.status, 200);
    assert.ok(adminFeeRecords.data.payments.some(payment => payment._id === paymentSubmission.data.payment._id));
    const verifiedPayment = await request(`/admin/fees/payments/${paymentSubmission.data.payment._id}/review`, { method: 'PATCH', cookie: adminLogin.cookie, body: { status: 'Verified' } });
    assert.equal(verifiedPayment.status, 200);
    const verifiedStudentFees = await request('/student/fees', { cookie: studentLogin.cookie });
    const verifiedObligation = verifiedStudentFees.data.obligations.find(item => item.academicYear === academicYear);
    assert.equal(verifiedObligation.verifiedPaidAmount, 125);
    assert.equal(verifiedObligation.outstandingAmount, 375);
    const wardenFees = await request('/warden/fees', { cookie: wardenLogin.cookie });
    assert.equal(wardenFees.status, 200);
    assert.ok(wardenFees.data.obligations.every(item => item.hostelType === undefined || item.hostelType === 'female'));
    assert.equal((await request('/warden/fees', { cookie: studentLogin.cookie })).status, 403);
    assert.equal((await request('/warden/fees/payments', {
      method: 'POST', cookie: studentLogin.cookie, headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { obligationId: verifiedObligation._id, amount: 1, paymentDate: '2026-11-07' }
    })).status, 403, 'students cannot record cash payments through the warden endpoint');
    const cashIdempotencyKey = crypto.randomUUID();
    const cashPayment = await request('/warden/fees/payments', {
      method: 'POST', cookie: wardenLogin.cookie, headers: { 'Idempotency-Key': cashIdempotencyKey }, body: {
        obligationId: verifiedObligation._id, amount: 200, paymentDate: '2026-11-07', notes: 'Paid at warden office'
      }
    });
    assert.equal(cashPayment.status, 201);
    assert.equal(cashPayment.data.payment.paymentMethod, 'Cash');
    assert.equal(cashPayment.data.payment.status, 'Verified');
    assert.equal(String(cashPayment.data.payment.receivedBy), String(warden._id));
    assert.match(cashPayment.data.payment.receiptNumber, /^CASH-[0-9A-F-]{36}$/);
    assert.equal(cashPayment.data.payment.notes, 'Paid at warden office');
    assert.equal(new Date(cashPayment.data.payment.paymentDate).toISOString().slice(0, 10), '2026-11-07');
    const replayCashPayment = await request('/warden/fees/payments', {
      method: 'POST', cookie: wardenLogin.cookie, headers: { 'Idempotency-Key': cashIdempotencyKey }, body: {
        obligationId: verifiedObligation._id, amount: 200, paymentDate: '2026-11-07', notes: 'Paid at warden office'
      }
    });
    assert.equal(replayCashPayment.status, 200);
    assert.equal(replayCashPayment.data.replayed, true);
    assert.equal(replayCashPayment.data.payment._id, cashPayment.data.payment._id);
    assert.equal(await FeePayment.countDocuments({ cashIdempotencyKey }), 1);
    assert.equal(await AuditLog.countDocuments({ action: 'cash-payment-recorded', target: student._id }), 1);
    const overpayment = await request('/warden/fees/payments', {
      method: 'POST', cookie: wardenLogin.cookie, headers: { 'Idempotency-Key': crypto.randomUUID() }, body: {
        obligationId: verifiedObligation._id, amount: 176, paymentDate: '2026-11-07'
      }
    });
    assert.equal(overpayment.status, 409);
    assert.equal(overpayment.data.code, 'AMOUNT_EXCEEDS_BALANCE');
    const cashUpdatedStudentFees = await request('/student/fees', { cookie: studentLogin.cookie });
    const cashUpdatedObligation = cashUpdatedStudentFees.data.obligations.find(item => item.academicYear === academicYear);
    assert.equal(cashUpdatedObligation.verifiedPaidAmount, 325);
    assert.equal(cashUpdatedObligation.outstandingAmount, 175);
    assert.ok(cashUpdatedStudentFees.data.payments.some(item => item._id === cashPayment.data.payment._id && item.receivedBy._id === String(warden._id)));
    const cashInAdminRecords = await request('/admin/fees', { cookie: adminLogin.cookie });
    assert.ok(cashInAdminRecords.data.payments.some(item =>
      item._id === cashPayment.data.payment._id && item.receiptNumber === cashPayment.data.payment.receiptNumber &&
      item.receivedBy?.registrationNumber === wardenReg
    ));
    assert.ok((await request('/warden/fees', { cookie: wardenLogin.cookie })).data.payments.some(item => item._id === cashPayment.data.payment._id));
    const filteredAdminFees = await request(`/admin/fees?hostelType=female&villa=${encodeURIComponent(testVilla)}&paymentStatus=Partially%20Paid`, { cookie: adminLogin.cookie });
    assert.ok(filteredAdminFees.data.obligations.some(item => item._id === verifiedObligation._id));
    assert.ok(filteredAdminFees.data.totals.collected >= 325);
    const complaintsBefore = await MaintenanceComplaint.countDocuments({ hostelType: 'female', villa: testVilla, status: { $nin: ['Resolved', 'Closed'] } });
    const complaintIdempotencyKey = crypto.randomUUID();
    const complaintPayload = { category: 'Electricity', subject: 'Study light repair', description: 'Integration test maintenance issue.' };
    const complaintWithoutIdempotencyKey = await request('/student/complaints', {
      method: 'POST', cookie: studentLogin.cookie, body: complaintPayload
    });
    assert.equal(complaintWithoutIdempotencyKey.status, 400);
    const studentComplaint = await request('/student/complaints', {
      method: 'POST', cookie: studentLogin.cookie, headers: { 'Idempotency-Key': complaintIdempotencyKey }, body: complaintPayload
    });
    assert.equal(studentComplaint.status, 201);
    createdComplaints.push(studentComplaint.data.complaint.id);
    assert.equal(studentComplaint.data.complaint.status, 'Pending');
    const repeatedComplaintSubmission = await request('/student/complaints', {
      method: 'POST', cookie: studentLogin.cookie, headers: { 'Idempotency-Key': complaintIdempotencyKey }, body: complaintPayload
    });
    assert.equal(repeatedComplaintSubmission.status, 200);
    assert.equal(repeatedComplaintSubmission.data.replayed, true);
    assert.equal(repeatedComplaintSubmission.data.complaint.id, studentComplaint.data.complaint.id);
    const reusedComplaintKey = await request('/student/complaints', {
      method: 'POST', cookie: studentLogin.cookie, headers: { 'Idempotency-Key': complaintIdempotencyKey },
      body: { ...complaintPayload, description: 'A different issue with the same submission key.' }
    });
    assert.equal(reusedComplaintKey.status, 409);
    assert.equal(await MaintenanceComplaint.countDocuments({ submissionIdempotencyKey: complaintIdempotencyKey }), 1);
    const complaintRecord = await MaintenanceComplaint.findById(studentComplaint.data.complaint.id).lean();
    assert.equal(String(complaintRecord.student), String(student._id));
    assert.equal(String(complaintRecord.assignedWarden), String(warden._id));
    assert.equal(complaintRecord.roomId, savedAllocation.roomId);
    const wardenComplaintNotification = (await request('/notifications', { cookie: wardenLogin.cookie })).data.notifications.find(item => item.complaintId === studentComplaint.data.complaint.id);
    const adminComplaintNotification = (await request('/notifications', { cookie: adminLogin.cookie })).data.notifications.find(item => item.complaintId === studentComplaint.data.complaint.id);
    assert.equal(wardenComplaintNotification.title, 'New complaint received');
    assert.equal(adminComplaintNotification.title, 'New student complaint');
    assert.ok((await request(`/student/complaints?complaint=${studentComplaint.data.complaint.id}`, { cookie: studentLogin.cookie })).data.complaints.length === 1);
    assert.ok((await request(`/admin/complaints?complaint=${studentComplaint.data.complaint.id}`, { cookie: adminLogin.cookie })).data.complaints.length === 1);
    assert.equal((await request('/notifications', { cookie: wardenLogin.cookie })).data.notifications.filter(item => item.complaintId === studentComplaint.data.complaint.id).length, 1);
    assert.equal((await request('/notifications', { cookie: adminLogin.cookie })).data.notifications.filter(item => item.complaintId === studentComplaint.data.complaint.id).length, 1);
    const failedComplaintKey = crypto.randomUUID();
    const originalNotificationCreate = PortalNotification.create;
    const originalConsoleError = console.error;
    const capturedErrors = [];
    PortalNotification.create = async () => { throw new Error('Injected notification write failure'); };
    console.error = (...args) => capturedErrors.push(args);
    let failedComplaintSubmission;
    try {
      failedComplaintSubmission = await request('/student/complaints', {
        method: 'POST', cookie: studentLogin.cookie, headers: { 'Idempotency-Key': failedComplaintKey },
        body: { ...complaintPayload, subject: 'Notification failure test' }
      });
    } finally {
      PortalNotification.create = originalNotificationCreate;
      console.error = originalConsoleError;
    }
    assert.equal(failedComplaintSubmission.status, 500);
    assert.ok(failedComplaintSubmission.data.requestId);
    const failureLog = capturedErrors.find(([message, details]) =>
      message === '[api] Request failed.' && details.requestId === failedComplaintSubmission.data.requestId
    )?.[1];
    assert.ok(failureLog, 'the request ID is present in the server error log');
    assert.equal(failureLog.operation, 'student-complaint-submit');
    assert.equal(failureLog.stage, 'create complaint notifications');
    assert.match(failureLog.errorStack, /Injected notification write failure/);
    assert.equal(await MaintenanceComplaint.countDocuments({ submissionIdempotencyKey: failedComplaintKey }), 0, 'notification failure rolls back the complaint');
    const scopedComplaints = await request('/warden/complaints', { cookie: wardenLogin.cookie });
    assert.ok(scopedComplaints.data.complaints.some(value => value._id === studentComplaint.data.complaint.id));
    assert.equal(scopedComplaints.data.complaints.every(value => value.hostelType === 'female' && value.villa === testVilla), true);
    const anotherWardenCannotReadComplaint = await request(`/warden/complaints?complaint=${studentComplaint.data.complaint.id}`, { cookie: maleWardenLogin.cookie });
    assert.equal(anotherWardenCannotReadComplaint.data.complaints.length, 0);
    assert.equal((await request(`/warden/complaints/${studentComplaint.data.complaint.id}/status`, {
      method: 'PATCH', cookie: maleWardenLogin.cookie, body: { status: 'In Progress', actionNote: 'Unauthorized', resolutionNote: '' }
    })).status, 404);
    const startComplaint = await request(`/warden/complaints/${studentComplaint.data.complaint.id}/status`, {
      method: 'PATCH', cookie: wardenLogin.cookie,
      body: { status: 'In Progress', actionNote: 'Technician assigned.', resolutionNote: '' }
    });
    assert.equal(startComplaint.status, 200);
    assert.equal(startComplaint.data.complaint.status, 'In Progress');
    const studentComplaintAfterWardenAction = await request(`/student/complaints?complaint=${studentComplaint.data.complaint.id}`, { cookie: studentLogin.cookie });
    assert.equal(studentComplaintAfterWardenAction.status, 200);
    assert.equal(studentComplaintAfterWardenAction.data.complaints[0].status, 'In Progress');
    assert.equal(studentComplaintAfterWardenAction.data.complaints[0].actionNote, 'Technician assigned.');
    const studentComplaintNotices = (await request('/notifications', { cookie: studentLogin.cookie })).data.notifications.filter(item => item.complaintId === studentComplaint.data.complaint.id);
    assert.equal(studentComplaintNotices.filter(item => item.title === 'Your complaint is now In Progress').length, 1);
    const repeatedStart = await request(`/warden/complaints/${studentComplaint.data.complaint.id}/status`, {
      method: 'PATCH', cookie: wardenLogin.cookie,
      body: { status: 'In Progress', actionNote: 'Technician assigned.', resolutionNote: '' }
    });
    assert.equal(repeatedStart.status, 200);
    assert.equal((await request('/notifications', { cookie: studentLogin.cookie })).data.notifications.filter(item => item.complaintId === studentComplaint.data.complaint.id).length, 1, 'repeating the same status does not duplicate its notification');
    const resolvedByAdmin = await request(`/admin/complaints/${studentComplaint.data.complaint.id}/status`, {
      method: 'PATCH', cookie: adminLogin.cookie,
      body: { status: 'Resolved', actionNote: 'Repair checked.', resolutionNote: 'Light fixture replaced.' }
    });
    assert.equal(resolvedByAdmin.status, 200);
    assert.equal(resolvedByAdmin.data.complaint.actionHistory.at(-1).actorRole, 'admin');
    const studentComplaintAfterResolution = await request(`/student/complaints?complaint=${studentComplaint.data.complaint.id}`, { cookie: studentLogin.cookie });
    assert.equal(studentComplaintAfterResolution.data.complaints[0].status, 'Resolved');
    assert.equal(studentComplaintAfterResolution.data.complaints[0].resolutionNote, 'Light fixture replaced.');
    assert.equal(studentComplaintAfterResolution.data.complaints[0].actionHistory.at(-1).actionNote, 'Repair checked.');
    assert.ok((await request('/notifications', { cookie: studentLogin.cookie })).data.notifications.some(item => item.complaintId === studentComplaint.data.complaint.id && item.title === 'Your complaint has been updated'));
    const legacyComplaint = await MaintenanceComplaint.create({
      student: student._id, hostelType: 'female', villa: testVilla, roomId: savedAllocation.roomId,
      category: 'Water / Plumbing', subject: 'Legacy complaint record', description: 'Existing complaint without a warden reference.',
      status: 'Pending'
    });
    createdComplaints.push(legacyComplaint._id);
    await PortalNotification.create({
      recipient: warden._id, kind: 'warden-complaint', title: 'Legacy complaint received',
      body: `New complaint for ${testVilla}.`, complaint: legacyComplaint._id
    });
    assert.ok((await request('/notifications', { cookie: wardenLogin.cookie })).data.notifications.some(item => item.complaintId === String(legacyComplaint._id)));
    const legacyComplaintUpdate = await request(`/warden/complaints/${legacyComplaint.id}/status`, {
      method: 'PATCH', cookie: wardenLogin.cookie,
      body: { status: 'Resolved', actionNote: 'Legacy record reviewed.', resolutionNote: 'Existing issue was fixed.' }
    });
    assert.equal(legacyComplaintUpdate.status, 200);
    assert.equal(legacyComplaintUpdate.data.complaint.status, 'Resolved');
    const reopenedComplaint = await request(`/admin/complaints/${studentComplaint.data.complaint.id}/status`, {
      method: 'PATCH', cookie: adminLogin.cookie,
      body: { status: 'In Progress', actionNote: 'Reopened for follow-up.', resolutionNote: '' }
    });
    assert.equal(reopenedComplaint.data.complaint.status, 'In Progress');
    assert.equal((await request('/student/complaints', { cookie: maleStudentLogin.cookie })).data.complaints.some(item => item._id === studentComplaint.data.complaint.id), false);
    assert.equal((await request('/admin/complaints?hostelType=female&category=Electricity&status=In%20Progress', { cookie: adminLogin.cookie })).data.complaints.some(item => item._id === studentComplaint.data.complaint.id), true);
    for (const cookie of [studentLogin.cookie, wardenLogin.cookie, adminLogin.cookie]) {
      assert.equal((await request('/notifications/read-all', { method: 'PATCH', cookie })).status, 200);
    }
    const wardenSummary = await request('/warden/dashboard/summary', { cookie: wardenLogin.cookie });
    assert.equal(wardenSummary.data.summary.hostelType, 'female');
    assert.equal(wardenSummary.data.summary.villa, testVilla);
    assert.equal(wardenSummary.data.summary.maintenanceComplaints, complaintsBefore + 1);
    const adminDashboard = await request('/admin/dashboard/summary', { cookie: adminLogin.cookie });
    assert.ok(adminDashboard.data.summary.totalApprovedStudents >= 1);
    assert.equal(adminDashboard.data.summary.totalRooms, 1900);
    assert.equal(adminDashboard.data.summary.totalBeds, 6850);
    assert.equal(adminDashboard.data.summary.totalRegisteredWardens, 2);
    assert.equal(adminDashboard.data.summary.totalApprovedWardens, 2);
    assert.equal(adminDashboard.data.summary.occupiedBeds, 5);
    assert.equal(adminDashboard.data.summary.confirmedAllocations, 5);
    const femaleSummary = (await request('/admin/dashboard/summary?hostelType=female', { cookie: adminLogin.cookie })).data.summary;
    const maleSummary = (await request('/admin/dashboard/summary?hostelType=male', { cookie: adminLogin.cookie })).data.summary;
    assert.equal(femaleSummary.totalRegisteredStudents, 10);
    assert.equal(femaleSummary.totalApprovedStudents, 4);
    assert.equal(femaleSummary.occupiedBeds, 4);
    assert.equal(maleSummary.totalRegisteredStudents, 1);
    assert.equal(maleSummary.totalApprovedStudents, 1);
    assert.equal(maleSummary.occupiedBeds, 1);
    const femaleAdminStudents = await request('/admin/students?hostelType=female', { cookie: adminLogin.cookie });
    assert.ok(femaleAdminStudents.data.students.every(value => value.hostelType === 'female'));
    const wardenDashboard = await request('/warden/students', { cookie: wardenLogin.cookie });
    assert.equal(wardenDashboard.data.villa, testVilla);
    assert.equal(wardenDashboard.data.allocated.length, 4);
    assert.ok(wardenDashboard.data.allocated.every(value => value.villa === testVilla));
    assert.equal((await request('/admin/allocations', { cookie: wardenLogin.cookie })).status, 403);
    const femalePublicRooms = await request('/public/rooms?hostelType=female');
    const malePublicRooms = await request('/public/rooms?hostelType=male');
    assert.equal(femalePublicRooms.status, 200);
    assert.ok(femalePublicRooms.data.rooms.every(value => value.hostelType === 'female'));
    assert.ok(malePublicRooms.data.rooms.every(value => value.hostelType === 'male'));
    assert.equal(femalePublicRooms.data.rooms.some(value => value.roomId === maleRoom.roomId), false);
    assert.equal(malePublicRooms.data.rooms.some(value => value.roomId === room.roomId), false);
    assert.equal(JSON.stringify(femalePublicRooms.data).match(/fullName|registrationNumber|phone|address|email|passwordHash/), null);
    assert.equal((await request('/admin/allocations', { cookie: adminLogin.cookie })).data.allocations.length, 5);

    reconciliationRoom = await HostelRoom.findOne({ hostelType: 'female', villa: testVilla, roomType: 'Quad', occupiedBeds: 0, roomId: { $ne: room.roomId } });
    assert.ok(reconciliationRoom, 'test villa needs a free room for administrator reconciliation');
    const reconciliationPassword = `LegacyApproved${suffix}Aa!`;
    const unallocatedApproved = await User.create({ fullName: 'Approved without allocation', registrationNumber: `LEGACY/ALLOC/${suffix}`, email: `legacy-alloc-${suffix}@example.test`, phone: '+94770000924', address: 'Temporary integration record', gender: 'Female', role: 'student', status: 'Approved', isActive: true, passwordHash: await bcrypt.hash(reconciliationPassword, 12) });
    createdUsers.push(unallocatedApproved._id);
    const reconciliationList = await request('/admin/students/reconciliation', { cookie: adminLogin.cookie });
    assert.ok(reconciliationList.data.students.some(value => value._id === unallocatedApproved.id));
    assert.equal(await Allocation.countDocuments({ student: unallocatedApproved.id, status: 'Active' }), 0, 'approved legacy student remains unallocated until administrator confirms a preference');
    const setPreference = await request(`/admin/students/${unallocatedApproved.id}/reconciliation-preference`, { method: 'PATCH', cookie: adminLogin.cookie, body: { hostelType: 'female', preferredVilla: testVilla, preferredRoom: reconciliationRoom.roomId } });
    assert.equal(setPreference.status, 200);
    assert.equal((await User.findById(unallocatedApproved.id)).status, 'Approved');
    assert.equal(await Allocation.countDocuments({ student: unallocatedApproved.id, status: 'Active' }), 0, 'saving preference does not allocate until the explicit reconcile action');
    const reconciled = await request(`/admin/students/${unallocatedApproved.id}/reconcile-allocation`, { method: 'POST', cookie: adminLogin.cookie, body: {} });
    assert.equal(reconciled.status, 200);
    assert.equal(reconciled.data.allocation.roomId, reconciliationRoom.roomId);
    assert.equal((await HostelRoom.findById(reconciliationRoom.id)).occupiedBeds, 1);
    const reconciliationObligation = await AnnualFeeObligation.findOne({ student: unallocatedApproved._id, academicYear });
    assert.ok(reconciliationObligation, 'administrator reconciliation also creates the fee obligation');
    const preservedPayment = await FeePayment.create({ student: unallocatedApproved._id, obligation: reconciliationObligation._id, amount: 50, receiptReference: `retained-${suffix}`, status: 'Verified' });

    const beforeRemovalSummary = (await request('/admin/dashboard/summary', { cookie: adminLogin.cookie })).data.summary;
    assert.equal((await request(`/admin/students/${unallocatedApproved.id}/remove`, { method: 'PATCH', cookie: wardenLogin.cookie, body: {} })).status, 403, 'wardens do not receive removal permission');
    const removal = await request(`/admin/students/${unallocatedApproved.id}/remove`, { method: 'PATCH', cookie: adminLogin.cookie, body: {} });
    assert.equal(removal.status, 200);
    const removedStudent = await User.findById(unallocatedApproved.id);
    assert.equal(removedStudent.isRemoved, true);
    assert.equal(removedStudent.isActive, false);
    assert.equal(removedStudent.status, 'Suspended');
    const cancelledObligation = await AnnualFeeObligation.findOne({ student: unallocatedApproved._id, academicYear }).lean();
    assert.equal(cancelledObligation.status, 'Cancelled');
    assert.equal(await FeePayment.countDocuments({ _id: preservedPayment._id }), 1, 'cancelling an allocation keeps payment history');
    assert.equal(await Allocation.countDocuments({ student: unallocatedApproved.id, status: 'Active' }), 0);
    assert.equal(await Allocation.countDocuments({ student: unallocatedApproved.id, status: 'Released' }), 1);
    assert.equal((await HostelRoom.findById(reconciliationRoom.id)).occupiedBeds, 0);
    assert.equal((await request(`/admin/students/${unallocatedApproved.id}/remove`, { method: 'PATCH', cookie: adminLogin.cookie, body: {} })).status, 409, 'double removal does not release the bed twice');
    const afterRemovalSummary = (await request('/admin/dashboard/summary', { cookie: adminLogin.cookie })).data.summary;
    assert.equal(afterRemovalSummary.totalRegisteredStudents, beforeRemovalSummary.totalRegisteredStudents);
    const removedLogin = await request('/auth/login', { method: 'POST', body: { role: 'student', registrationNumber: unallocatedApproved.registrationNumber, password: reconciliationPassword } });
    assert.equal(removedLogin.status, 403);

    const wardenProfile = await request('/warden/profile', { cookie: wardenLogin.cookie });
    assert.equal(wardenProfile.status, 200);
    assert.equal(wardenProfile.data.profile.registrationNumber, warden.registrationNumber);
    assert.equal(wardenProfile.data.profile.hostelType, 'female');
    assert.equal(wardenProfile.data.profile.assignedVilla, testVilla);
    assert.equal(wardenProfile.data.profile.roomNumber, `V${villaNumber}`);
    const profileUpdate = await request('/warden/profile', {
      method: 'PATCH', cookie: wardenLogin.cookie,
      body: { fullName: 'Updated Warden Name', email: `updated-warden-${suffix}@example.test`, phone: '+94770000126', address: 'Updated warden address' }
    });
    assert.equal(profileUpdate.status, 200);
    assert.equal(profileUpdate.data.profile.fullName, 'Updated Warden Name');
    assert.equal(profileUpdate.data.profile.email, `updated-warden-${suffix}@example.test`);
    assert.equal(profileUpdate.data.profile.phone, '+94770000126');
    assert.equal(profileUpdate.data.profile.assignedVilla, testVilla);
    assert.equal((await request(`/admin/users?role=warden&search=${encodeURIComponent(wardenReg)}`, { cookie: adminLogin.cookie })).data.users.find(item => item._id === warden.id).fullName, 'Updated Warden Name');
    assert.equal((await request(`/public/wardens/contact?hostelType=female&villa=${villaNumber}`)).data.warden.fullName, 'Updated Warden Name');
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'warden', registrationNumber: wardenReg, password: wardenPassword } })).status, 200, 'profile edits do not affect registration-number login');
    assert.equal((await request('/warden/profile', {
      method: 'PATCH', cookie: wardenLogin.cookie,
      body: { fullName: 'Updated Warden Name', email: `updated-warden-${suffix}@example.test`, phone: '+94770000126', address: 'Updated warden address', assignedVilla: 'Villa 5' }
    })).status, 400, 'warden profile updates reject protected assignment fields');

    const adminAnnouncement = await request('/announcements', {
      method: 'POST', cookie: adminLogin.cookie,
      body: {
        title: `Admin villa notice ${suffix}`, content: 'Maintenance is planned for this villa.',
        targetAudience: 'all', hostelType: 'female', villa: testVilla
      }
    });
    assert.equal(adminAnnouncement.status, 201);
    const adminAnnouncementId = adminAnnouncement.data.announcement._id;
    createdAnnouncements.push(adminAnnouncementId);
    const femaleAnnouncementNotices = await request('/notifications', { cookie: wardenLogin.cookie });
    assert.ok(femaleAnnouncementNotices.data.notifications.some(item => item.announcementId === adminAnnouncementId));
    const maleAnnouncementNotices = await request('/notifications', { cookie: maleWardenLogin.cookie });
    assert.equal(maleAnnouncementNotices.data.notifications.some(item => item.announcementId === adminAnnouncementId), false);
    const studentAnnouncementNotices = await request('/notifications', { cookie: messageStudentLogin.cookie });
    const adminAnnouncementNotice = studentAnnouncementNotices.data.notifications.find(item => item.announcementId === adminAnnouncementId);
    assert.ok(adminAnnouncementNotice);
    assert.equal(adminAnnouncementNotice.title, `Admin villa notice ${suffix}`);
    assert.equal(studentAnnouncementNotices.data.unreadCount, 1, 'announcement notifications contribute to the persistent unread count');
    assert.equal((await request(`/notifications/${adminAnnouncementNotice.id}/read`, {
      method: 'PATCH', cookie: messageStudentLogin.cookie
    })).status, 200);
    assert.equal((await request('/notifications', { cookie: messageStudentLogin.cookie })).data.unreadCount, 0);
    assert.ok((await request('/announcements', { cookie: messageStudentLogin.cookie })).data.announcements.some(item => item._id === adminAnnouncementId));
    assert.equal((await request('/announcements', { cookie: maleStudentLogin.cookie })).data.announcements.some(item => item._id === adminAnnouncementId), false);

    const editedAdminAnnouncement = await request(`/announcements/${adminAnnouncementId}`, {
      method: 'PATCH', cookie: adminLogin.cookie,
      body: { title: `Edited admin notice ${suffix}`, content: 'Updated maintenance notice.', targetAudience: 'all' }
    });
    assert.equal(editedAdminAnnouncement.status, 200);
    assert.equal(editedAdminAnnouncement.data.announcement.hostelType, undefined, 'admins can clear an existing hostel/villa scope');
    const updatedStudentNotices = await request('/notifications', { cookie: messageStudentLogin.cookie });
    assert.equal(updatedStudentNotices.data.notifications.filter(item => item.announcementId === adminAnnouncementId).length, 1, 'editing does not duplicate announcement notifications');
    assert.equal(updatedStudentNotices.data.notifications.find(item => item.announcementId === adminAnnouncementId).title, `Edited admin notice ${suffix}`);
    assert.equal((await request(`/announcements/${adminAnnouncementId}`, {
      method: 'PATCH', cookie: wardenLogin.cookie,
      body: { title: 'Warden attempted edit', content: 'Not allowed', targetAudience: 'all' }
    })).status, 403);
    assert.equal((await request('/announcements', {
      method: 'POST', cookie: messageStudentLogin.cookie,
      body: { title: 'Student notice', content: 'Not allowed', targetAudience: 'all' }
    })).status, 403);

    const wardenAnnouncement = await request('/announcements', {
      method: 'POST', cookie: wardenLogin.cookie,
      body: { title: `Warden villa notice ${suffix}`, content: 'Please keep the common area clear.', targetAudience: 'students' }
    });
    assert.equal(wardenAnnouncement.status, 201);
    const wardenAnnouncementId = wardenAnnouncement.data.announcement._id;
    createdAnnouncements.push(wardenAnnouncementId);
    const wardenCreatedNotices = await request('/notifications', { cookie: wardenLogin.cookie });
    assert.equal(wardenCreatedNotices.data.notifications.some(item => item.announcementId === wardenAnnouncementId), false);
    const studentCreatedNotices = await request('/notifications', { cookie: messageStudentLogin.cookie });
    assert.ok(studentCreatedNotices.data.notifications.some(item => item.announcementId === wardenAnnouncementId));
    assert.equal((await request('/notifications', { cookie: adminLogin.cookie })).data.notifications.some(item => item.announcementId === wardenAnnouncementId), false);
    assert.equal((await request(`/announcements/${wardenAnnouncementId}`, {
      method: 'PATCH', cookie: adminLogin.cookie,
      body: { title: `Admin edited warden notice ${suffix}`, content: 'Administrator update.', targetAudience: 'students', hostelType: 'female', villa: testVilla }
    })).status, 200, 'admins may edit warden-authored announcements');
    assert.equal((await request(`/announcements/${wardenAnnouncementId}`, {
      method: 'PATCH', cookie: wardenLogin.cookie,
      body: { title: 'Warden edit', content: 'Not permitted', targetAudience: 'students' }
    })).status, 403);
    assert.equal((await request(`/announcements/${wardenAnnouncementId}`, {
      method: 'DELETE', cookie: maleWardenLogin.cookie
    })).status, 403);
    assert.equal((await request(`/announcements/${adminAnnouncementId}`, {
      method: 'DELETE', cookie: wardenLogin.cookie
    })).status, 403);
    assert.equal((await request(`/announcements/${wardenAnnouncementId}`, {
      method: 'DELETE', cookie: wardenLogin.cookie
    })).status, 200);
    assert.equal((await request('/notifications', { cookie: messageStudentLogin.cookie })).data.unreadCount, 0, 'deleting an announcement clears its stale unread notification');
    assert.equal((await request(`/announcements/${adminAnnouncementId}`, {
      method: 'DELETE', cookie: adminLogin.cookie
    })).status, 200);
    const adminDeletesWardenAnnouncement = await request('/announcements', {
      method: 'POST', cookie: wardenLogin.cookie,
      body: { title: `Admin removes warden notice ${suffix}`, content: 'This will be removed by the administrator.', targetAudience: 'students' }
    });
    assert.equal(adminDeletesWardenAnnouncement.status, 201);
    const adminDeletesWardenId = adminDeletesWardenAnnouncement.data.announcement._id;
    createdAnnouncements.push(adminDeletesWardenId);
    assert.equal((await request(`/announcements/${adminDeletesWardenId}`, {
      method: 'DELETE', cookie: adminLogin.cookie
    })).status, 200, 'admins may delete warden-authored announcements');

    const secondStudentMessage = await request('/student/messages', {
      method: 'POST', cookie: messageStudentLogin.cookie,
      body: { subject: 'Second message for deletion test', message: 'Please keep this in the warden inbox.' }
    });
    assert.equal(secondStudentMessage.status, 201);
    const secondConversationId = secondStudentMessage.data.conversation._id;
    createdWardenMessages.push(secondConversationId);
    const secondWardenNotification = (await request('/notifications', { cookie: wardenLogin.cookie })).data.notifications.find(item => item.kind === 'student-warden-message' && item.messageId === secondConversationId);
    assert.ok(secondWardenNotification);
    assert.equal((await request(`/student/messages/${studentMessage.data.conversation._id}`, {
      method: 'DELETE', cookie: maleStudentLogin.cookie
    })).status, 404, 'students cannot delete another student conversation');
    assert.equal((await request(`/student/messages/${studentMessage.data.conversation._id}`, {
      method: 'DELETE', cookie: messageStudentLogin.cookie
    })).status, 200);
    assert.equal((await request('/student/messages', { cookie: messageStudentLogin.cookie })).data.conversations.some(item => item._id === studentMessage.data.conversation._id), false);
    assert.equal((await request('/warden/messages', { cookie: wardenLogin.cookie })).data.conversations.some(item => item._id === studentMessage.data.conversation._id), true, 'student deletion does not remove the warden inbox copy');
    const hiddenStudentNotice = (await request('/notifications', { cookie: messageStudentLogin.cookie })).data.notifications.find(item => item.kind === 'warden-message-reply' && item.title === 'Reply from your warden');
    assert.equal(hiddenStudentNotice?.messageId, undefined, 'deleted conversations no longer have an active notification link');
    assert.equal((await request(`/warden/messages/${secondConversationId}`, {
      method: 'DELETE', cookie: wardenLogin.cookie
    })).status, 200);
    assert.equal((await request('/warden/messages', { cookie: wardenLogin.cookie })).data.conversations.some(item => item._id === secondConversationId), false);
    assert.equal((await request('/student/messages', { cookie: messageStudentLogin.cookie })).data.conversations.some(item => item._id === secondConversationId), true, 'warden deletion does not remove the student history copy');
    const hiddenWardenNotice = (await request('/notifications', { cookie: wardenLogin.cookie })).data.notifications.find(item => item.id === secondWardenNotification.id);
    assert.equal(hiddenWardenNotice?.messageId, undefined, 'warden-deleted conversations no longer have an active notification link');
    const wardenUnreadBeforeMarkAll = (await request('/notifications', { cookie: wardenLogin.cookie })).data.unreadCount;
    assert.ok(wardenUnreadBeforeMarkAll > 0);
    assert.equal((await request('/notifications/read-all', { method: 'PATCH', cookie: wardenLogin.cookie })).status, 200);
    assert.equal((await request('/notifications', { cookie: wardenLogin.cookie })).data.unreadCount, 0);
    const clearStudentNotifications = await request('/notifications/clear', { method: 'DELETE', cookie: messageStudentLogin.cookie });
    assert.equal(clearStudentNotifications.status, 200);
    assert.equal((await request('/notifications', { cookie: messageStudentLogin.cookie })).data.notifications.length, 0);
    assert.ok((await request('/notifications', { cookie: wardenLogin.cookie })).data.notifications.length > 0, 'clearing one account does not clear another account history');
    assert.ok(await PortalNotification.exists({ recipient: student._id, clearedAt: { $exists: true } }), 'cleared notification records are retained in MongoDB');
    assert.equal((await request('/auth/password-reset-requests', {
      method: 'POST', body: { role: 'admin', registrationNumber: admin.registrationNumber, newPassword: 'newpassword123', confirmPassword: 'newpassword123' }
    })).status, 400, 'administrator credentials cannot use the student/warden reset request');
    assert.equal((await request('/auth/admin-recovery/verify', {
      method: 'POST', body: { registrationNumber: student.registrationNumber, recoveryKey: adminRecoveryKey }
    })).status, 401, 'student registration numbers cannot access admin recovery');
    const adminRecovery = await request('/auth/admin-recovery/verify', {
      method: 'POST', body: { registrationNumber: admin.registrationNumber, recoveryKey: adminRecoveryKey }
    });
    assert.equal(adminRecovery.status, 200, 'the separately provisioned admin recovery key is accepted');
    const changedAdminPassword = `ChangedAdmin${suffix}Bb!`;
    assert.equal((await request('/auth/reset-password', {
      method: 'POST', body: { resetAuthorization: adminRecovery.data.resetAuthorization, newPassword: changedAdminPassword }
    })).status, 200);
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'admin', registrationNumber: admin.registrationNumber, password: adminPassword } })).status, 401);
    assert.equal((await request('/auth/login', { method: 'POST', body: { role: 'admin', registrationNumber: admin.registrationNumber, password: changedAdminPassword } })).status, 200);
  } finally {
    if (createdPasswordResetRequests.length) await PasswordResetRequest.deleteMany({ _id: { $in: createdPasswordResetRequests } });
    await AuditLog.deleteMany({
      action: { $in: ['password-reset-requested', 'password-reset-request-approved', 'password-reset-request-rejected'] },
      createdAt: { $gte: resetAuditStartedAt }
    });
    if (createdComplaints.length) await MaintenanceComplaint.deleteMany({ _id: { $in: createdComplaints } });
    if (createdContactMessages.length) await ContactMessage.deleteMany({ _id: { $in: createdContactMessages } });
    if (createdAnnouncements.length) {
      await PortalNotification.deleteMany({ announcement: { $in: createdAnnouncements } });
      await Announcement.deleteMany({ _id: { $in: createdAnnouncements } });
    }
    if (createdUsers.length) await PortalNotification.deleteMany({ recipient: { $in: createdUsers } });
    if (createdWardenMessages.length) {
      await PortalNotification.deleteMany({ message: { $in: createdWardenMessages } });
      await WardenMessage.deleteMany({ _id: { $in: createdWardenMessages } });
    }
    if (createdUsers.length) {
      await AuditLog.deleteMany({ target: { $in: createdUsers } });
      await WardenRoom.updateMany({ warden: { $in: createdUsers } }, { $unset: { warden: '', assignedBy: '' } });
      await Allocation.deleteMany({ student: { $in: createdUsers } });
      await FeePayment.deleteMany({ student: { $in: createdUsers } });
      await DemoFeeTransaction.deleteMany({ student: { $in: createdUsers } });
      await AnnualFeeObligation.deleteMany({ student: { $in: createdUsers } });
      await User.deleteMany({ _id: { $in: createdUsers } });
    }
    if (legacyRoom) await HostelRoom.deleteOne({ _id: legacyRoom._id });
    if (legacyRequestRoom) await HostelRoom.deleteOne({ _id: legacyRequestRoom._id });
    for (const assignedRoom of [room, maleRoom, reconciliationRoom].filter(Boolean)) {
      const active = await Allocation.countDocuments({ room: assignedRoom._id, status: 'Active' });
      await HostelRoom.updateOne({ _id: assignedRoom._id }, { $set: { occupiedBeds: active } });
    }
    if (testVilla && savedVilla) await HostelVilla.replaceOne({ hostelType: 'female', name: testVilla }, savedVilla, { upsert: true });
    else if (testVilla) await HostelVilla.deleteOne({ hostelType: 'female', name: testVilla });
    if (testVilla && savedMaleVilla) await HostelVilla.replaceOne({ hostelType: 'male', name: testVilla }, savedMaleVilla, { upsert: true });
    else if (testVilla) await HostelVilla.deleteOne({ hostelType: 'male', name: testVilla });
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.name === testDatabaseName && /^room_workflow_test_[a-f0-9]{16}$/.test(testDatabaseName)) await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  }
});
