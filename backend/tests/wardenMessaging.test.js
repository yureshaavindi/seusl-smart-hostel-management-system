import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import PortalNotification from '../src/models/PortalNotification.js';
import Announcement from '../src/models/Announcement.js';
import MaintenanceComplaint from '../src/models/MaintenanceComplaint.js';
import User from '../src/models/User.js';
import WardenMessage from '../src/models/WardenMessage.js';
import HostelRule from '../src/models/HostelRule.js';
import PasswordResetToken from '../src/models/PasswordResetToken.js';
import PasswordResetRequest from '../src/models/PasswordResetRequest.js';

test('warden phone display requires explicit administrator approval', () => {
  const warden = new User({ role: 'warden' });
  assert.equal(warden.publicPhoneApproved, false);
});

test('warden message threads default to New and persist allocation scope', async () => {
  const student = new mongoose.Types.ObjectId();
  const warden = new mongoose.Types.ObjectId();
  const conversation = new WardenMessage({
    student,
    warden,
    hostelType: 'female',
    villa: 'Villa 1',
    subject: 'Room maintenance',
    messages: [{ sender: student, senderRole: 'student', text: 'Please check the room light.' }]
  });
  await assert.doesNotReject(conversation.validate());
  assert.equal(conversation.status, 'New');
  assert.equal(conversation.messages.length, 1);
});

test('warden message threads reject invalid hostel/villa scope and empty content', async () => {
  const conversation = new WardenMessage({
    student: new mongoose.Types.ObjectId(),
    warden: new mongoose.Types.ObjectId(),
    hostelType: 'other',
    villa: 'Villa 6',
    subject: '',
    messages: []
  });
  let error;
  try { await conversation.validate(); }
  catch (validationError) { error = validationError; }
  assert.ok(error);
  assert.ok(error.errors.hostelType);
  assert.ok(error.errors.villa);
  assert.ok(error.errors.subject);
  assert.ok(error.errors.messages);
});

test('portal notifications require a recipient and persist as unread', async () => {
  const notification = new PortalNotification({
    recipient: new mongoose.Types.ObjectId(),
    kind: 'student-warden-message',
    title: 'New student message',
    body: 'New message from a student in Villa 1.',
    message: new mongoose.Types.ObjectId()
  });
  await assert.doesNotReject(notification.validate());
  assert.equal(notification.readAt, undefined);
});

test('announcement notifications reference an announcement without requiring a message thread', async () => {
  const notification = new PortalNotification({
    recipient: new mongoose.Types.ObjectId(),
    kind: 'announcement',
    title: 'Water outage notice',
    body: 'Published today.',
    announcement: new mongoose.Types.ObjectId()
  });
  await assert.doesNotReject(notification.validate());
  assert.equal(notification.message, undefined);
});

test('announcement records validate authors, audiences and scoped hostel values', async () => {
  const announcement = new Announcement({
    author: new mongoose.Types.ObjectId(),
    authorRole: 'warden',
    title: 'Villa maintenance',
    content: 'Water service will be interrupted this afternoon.',
    targetAudience: 'students',
    hostelType: 'female',
    villa: 'Villa 1'
  });
  await assert.doesNotReject(announcement.validate());
  const invalid = new Announcement({
    author: new mongoose.Types.ObjectId(), authorRole: 'student', title: 'x', content: '',
    targetAudience: 'nobody', hostelType: 'other', villa: 'Villa 6'
  });
  await assert.rejects(invalid.validate());
});

test('maintenance complaints require a subject and retain status action history', async () => {
  const student = new mongoose.Types.ObjectId();
  const warden = new mongoose.Types.ObjectId();
  const complaint = new MaintenanceComplaint({
    student,
    assignedWarden: warden,
    hostelType: 'female',
    villa: 'Villa 1',
    roomId: 'V1-F1-R001',
    building: 'Villa 1',
    floor: 1,
    roomNumber: '001',
    category: 'Electricity',
    subject: 'Study light repair',
    description: 'The desk light is not working.',
    actionHistory: [{
      actor: warden, actorRole: 'warden', status: 'In Progress',
      actionNote: 'Electrician assigned.'
    }]
  });
  await assert.doesNotReject(complaint.validate());
  assert.equal(complaint.status, 'Pending');
  assert.equal(complaint.actionHistory[0].status, 'In Progress');
  const missingSubject = new MaintenanceComplaint({
    student, hostelType: 'female', villa: 'Villa 1', roomId: 'V1-F1-R001',
    category: 'Electricity', description: 'The desk light is not working.'
  });
  await assert.rejects(missingSubject.validate());
  assert.equal(MaintenanceComplaint.schema.path('submissionIdempotencyKey').options.select, false);
  const submissionKeyIndex = MaintenanceComplaint.schema.indexes().find(([keys]) => keys.submissionIdempotencyKey === 1);
  assert.ok(submissionKeyIndex);
  assert.equal(submissionKeyIndex[1].unique, true);
  assert.deepEqual(submissionKeyIndex[1].partialFilterExpression, { submissionIdempotencyKey: { $type: 'string' } });
});

test('complaint notifications persist complaint references and recipient-local clearing', async () => {
  const notification = new PortalNotification({
    recipient: new mongoose.Types.ObjectId(),
    kind: 'complaint-update',
    title: 'Your complaint is now In Progress',
    body: 'Complaint 123456 · In Progress',
    complaint: new mongoose.Types.ObjectId(),
    clearedAt: new Date()
  });

  test('hostel rules persist scope, author, publication and importance state', async () => {
    const rule = new HostelRule({
      title: 'Quiet hours',
      description: 'Keep noise low after 10 PM.',
      category: 'Conduct',
      hostelType: 'female',
      villa: 'Villa 2',
      createdBy: new mongoose.Types.ObjectId(),
      updatedBy: new mongoose.Types.ObjectId(),
      published: true,
      important: true
    });
    await assert.doesNotReject(rule.validate());
    const invalid = new HostelRule({
      title: 'Bad scope', description: 'Invalid villa selection.', category: 'Other',
      hostelType: 'female', villa: 'Villa 8',
      createdBy: new mongoose.Types.ObjectId(), updatedBy: new mongoose.Types.ObjectId()
    });
    await assert.rejects(invalid.validate());
  });

  test('password reset tokens store a hash, expiry and single-use timestamp', async () => {
    const token = new PasswordResetToken({
      user: new mongoose.Types.ObjectId(),
      tokenHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000)
    });
    await assert.doesNotReject(token.validate());
    assert.equal(token.toJSON().tokenHash, undefined);
    assert.equal(token.purpose, 'admin-key');
    assert.equal(token.consumedAt, undefined);
    const recoveryIndex = PasswordResetToken.schema.indexes().find(([keys]) =>
      keys.user === 1 && keys.purpose === 1
    );
    assert.ok(recoveryIndex, 'active recovery authorizations are uniquely indexed by user and purpose');
    assert.equal(recoveryIndex[1].unique, true);
    assert.deepEqual(recoveryIndex[1].partialFilterExpression, { consumedAt: null });
    token.consumedAt = null;
    await assert.doesNotReject(token.validate());
    assert.equal(token.consumedAt, null);
    const ttlIndex = PasswordResetToken.schema.indexes().find(([keys]) => keys.expiresAt === 1);
    assert.equal(ttlIndex[1].expireAfterSeconds, 0);
    assert.equal(PasswordResetToken.schema.path('tokenHash').options.unique, true);
    assert.equal(PasswordResetToken.schema.path('tokenHash').options.select, false);
    const indexKeyPatterns = PasswordResetToken.schema.indexes().map(([keys]) => JSON.stringify(keys));
    assert.equal(new Set(indexKeyPatterns).size, indexKeyPatterns.length, 'token schema declares no duplicate index key patterns');
  });
  test('administrator and legacy recovery credentials are excluded from normal reads and serialization', () => {
    assert.equal(User.schema.path('adminRecoveryKeyHash').options.select, false);
    for (const field of ['recoveryPinHash', 'recoveryFailedAttempts', 'recoveryLockedUntil']) {
      assert.equal(User.schema.path(field).options.select, false, `${field} is excluded from normal user reads`);
      assert.equal(User.schema.path(field).options.immutable, true, `${field} cannot be changed through the current model`);
    }
    const user = new User({
      role: 'student', adminRecoveryKeyHash: 'admin-key-hash', tokenVersion: 3
    });
    const serialized = user.toJSON();
    for (const field of ['adminRecoveryKeyHash', 'tokenVersion']) {
      assert.equal(serialized[field], undefined, `${field} is never serialized`);
    }
    const legacyUser = User.hydrate({
      _id: new mongoose.Types.ObjectId(),
      fullName: 'Legacy user',
      registrationNumber: 'LEGACY/USER',
      email: 'legacy@example.test',
      phone: '0000000000',
      address: 'Legacy',
      role: 'student',
      recoveryPinHash: 'legacy-pin-hash',
      recoveryFailedAttempts: 3,
      recoveryLockedUntil: new Date()
    });
    const legacySerialized = legacyUser.toJSON();
    for (const field of ['recoveryPinHash', 'recoveryFailedAttempts', 'recoveryLockedUntil']) {
      assert.equal(legacySerialized[field], undefined, `legacy ${field} is never serialized`);
    }
  });
  test('password reset requests keep pending hashes private and allow one pending request per user', async () => {
    const request = new PasswordResetRequest({
      user: new mongoose.Types.ObjectId(),
      role: 'student',
      pendingPasswordHash: 'bcrypt-hash-value'
    });
    await assert.doesNotReject(request.validate());
    assert.equal(PasswordResetRequest.schema.path('pendingPasswordHash').options.select, false);
    assert.equal(request.toJSON().pendingPasswordHash, undefined);
    const pendingIndex = PasswordResetRequest.schema.indexes().find(([keys]) => keys.user === 1);
    assert.ok(pendingIndex);
    assert.equal(pendingIndex[1].unique, true);
    assert.deepEqual(pendingIndex[1].partialFilterExpression, { status: 'Pending' });
  });
  await assert.doesNotReject(notification.validate());
  assert.ok(notification.clearedAt);
});
