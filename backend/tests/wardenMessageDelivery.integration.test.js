import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import Allocation from '../src/models/Allocation.js';
import PortalNotification from '../src/models/PortalNotification.js';
import User from '../src/models/User.js';
import WardenRoom from '../src/models/WardenRoom.js';

test('students can queue private messages until their villa is assigned a warden', {
  skip: !process.env.MONGODB_TEST_URI,
  timeout: 30_000
}, async t => {
  const dbName = `warden_messages_${randomUUID().replaceAll('-', '')}`;
  const previousSecret = process.env.JWT_SECRET;
  const secret = randomUUID();
  process.env.JWT_SECRET = secret;
  let server;
  t.after(async () => {
    try {
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  });
  await mongoose.connect(process.env.MONGODB_TEST_URI, { dbName, serverSelectionTimeoutMS: 5000 });
  const account = (id, role, extra = {}) => User.create({
    fullName: `Fixture ${id}`, registrationNumber: id, email: `${id}@example.test`, role,
    phone: '+94770000000', address: 'Fixture', passwordHash: 'unused-fixture-hash',
    status: 'Approved', isActive: true,
    ...(role !== 'admin' && { hostelType: 'male', gender: 'Male' }),
    ...extra
  });
  const [student, unallocated, warden, otherWarden, admin] = await Promise.all([
    account('student', 'student'), account('unallocated', 'student'), account('warden', 'warden'),
    account('other-warden', 'warden', { assignedVilla: 'Villa 2', wardenVillaKey: 'male:Villa 2' }),
    account('admin', 'admin')
  ]);
  await WardenRoom.create({ hostelType: 'male', villa: 'Villa 1', roomNumber: 'V1' });
  await Allocation.create({
    student: student._id, hostelType: 'male', villa: 'Villa 1', roomId: 'M-V1-F1-R002',
    room: new mongoose.Types.ObjectId(), floor: 1, roomNumber: '002', bedNumber: 'B1', allocatedBy: admin._id
  });

  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, user, { method = 'GET', body } = {}) {
    const token = jwt.sign({ role: user.role }, secret, {
      subject: String(user._id), issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web'
    });
    const response = await fetch(base + path, {
      method, headers: { Cookie: `seusl_session=${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  }
  const send = (subject, sender = student) => request('/student/messages', sender, {
    method: 'POST', body: { subject, message: 'Hi, I have a question about my hostel room.' }
  });

  assert.equal((await send('Room question', unallocated)).status, 409);
  const queued = await send('Introduction');
  assert.equal(queued.status, 201);
  assert.equal(queued.data.conversation.status, 'Pending Assignment');
  assert.equal(queued.data.conversation.warden, null);
  const queuedId = queued.data.conversation._id;
  const cancelled = await send('Cancelled message');
  assert.equal(cancelled.status, 201);
  assert.equal((await request(`/student/messages/${cancelled.data.conversation._id}`, student, { method: 'DELETE' })).status, 200);
  const studentInbox = await request('/student/messages', student);
  assert.equal(studentInbox.data.assignment.warden, null);
  assert.deepEqual(studentInbox.data.conversations.map(row => row._id), [queuedId]);
  assert.deepEqual((await request('/student/messages', unallocated)).data.conversations, []);
  assert.deepEqual((await request('/warden/messages', otherWarden)).data.conversations, []);
  assert.equal(await PortalNotification.countDocuments({ kind: 'student-warden-message' }), 0);

  const [appointment, concurrentSend] = await Promise.all([
    request(`/admin/users/${warden._id}/warden-contact`, admin, {
      method: 'PATCH', body: {
        phone: warden.phone, hostelType: 'male', assignedVilla: 'Villa 1', publicPhoneApproved: false
      }
    }),
    send('Concurrent message')
  ]);
  assert.equal(appointment.status, 200);
  assert.equal(concurrentSend.status, 201);
  const direct = await send('Message after assignment');
  assert.equal(direct.status, 201);
  assert.equal(direct.data.conversation.status, 'New');

  const idSet = [queuedId, concurrentSend.data.conversation._id, direct.data.conversation._id].sort();
  const inbox = await request('/warden/messages', warden);
  assert.equal(inbox.status, 200);
  assert.deepEqual(inbox.data.conversations.map(row => row._id).sort(), idSet);
  assert.ok(inbox.data.conversations.every(row => row.status === 'New' && row.warden === String(warden._id)));
  const notices = await PortalNotification.find({ recipient: warden._id, kind: 'student-warden-message' }).lean();
  assert.deepEqual(notices.map(notice => String(notice.message)).sort(), idSet);
  assert.deepEqual((await request('/warden/messages', otherWarden)).data.conversations, []);

  const reply = await request(`/warden/messages/${queuedId}/replies`, warden, {
    method: 'POST', body: { message: 'Hi, how can I help?' }
  });
  assert.equal(reply.status, 200);
  const delivered = (await request('/student/messages', student)).data.conversations.find(row => row._id === queuedId);
  assert.equal(delivered.status, 'Replied');
  assert.equal(delivered.warden.fullName, warden.fullName);
  assert.equal(delivered.messages.at(-1).text, 'Hi, how can I help?');
});
