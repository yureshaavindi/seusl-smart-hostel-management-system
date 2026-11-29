import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import Allocation from '../src/models/Allocation.js';
import HostelRoom from '../src/models/HostelRoom.js';
import MaintenanceComplaint from '../src/models/MaintenanceComplaint.js';
import User from '../src/models/User.js';

test('complaint photos stay private and AI suggestions preserve the complaint workflow', {
  skip: !process.env.MONGODB_TEST_URI,
  timeout: 30_000
}, async t => {
  const dbName = `complaint_evidence_${randomUUID().replaceAll('-', '')}`;
  const originalSecret = process.env.JWT_SECRET;
  const originalKey = process.env.OPENAI_API_KEY;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  process.env.JWT_SECRET = randomUUID();
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  let server;
  t.after(async () => {
    try {
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      if (originalSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = originalSecret;
      if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = originalKey;
      if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });
  await mongoose.connect(process.env.MONGODB_TEST_URI, { dbName, serverSelectionTimeoutMS: 5000 });
  const createUser = (name, role, villa) => User.create({
    fullName: name, registrationNumber: name, email: `${name}@example.test`,
    phone: '000', address: 'Fixture', passwordHash: 'fixture-hash', role,
    ...(role !== 'admin' && { gender: 'Female', hostelType: 'female' }),
    assignedVilla: villa, status: 'Approved', isActive: true
  });
  const [student, peer, warden, otherWarden, admin] = await Promise.all([
    createUser('student', 'student'), createUser('peer', 'student'),
    createUser('warden', 'warden', 'Villa 1'), createUser('other-warden', 'warden', 'Villa 2'),
    createUser('admin', 'admin')
  ]);
  const room = await HostelRoom.create({
    hostelType: 'female', roomId: 'F-TEST', villa: 'Villa 1', floor: 1, roomNumber: '001',
    roomType: 'Quad', capacity: 4, occupiedBeds: 1, annualRoomFee: 2000
  });
  await Allocation.create({
    student: student._id, room: room._id, roomId: room.roomId, hostelType: room.hostelType,
    villa: room.villa, floor: room.floor, roomNumber: room.roomNumber, bedNumber: 'B1', allocatedBy: admin._id
  });

  const fetchLocal = globalThis.fetch;
  const providerRequests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://api.openai.com/v1/chat/completions') return fetchLocal(url, options);
    const body = JSON.parse(options.body);
    providerRequests.push(body);
    const content = body.messages[1].content;
    if (content === 'Is there space right now?') {
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        topic: 'availability', answer: 'Check the current room availability below.'
      }) } }] });
    }
    if (typeof content === 'string') return Response.json({ error: 'upstream unavailable' }, { status: 503 });
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      category: 'Water / Plumbing', urgency: 'High', summary: 'Reported water leak.',
      damage: 'Visible water staining.'
    }) } }] });
  });

  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  async function request(path, { user, method = 'GET', body, key } = {}) {
    const headers = new Headers();
    if (user) headers.set('Cookie', `seusl_session=${jwt.sign({ role: user.role }, process.env.JWT_SECRET, {
      subject: String(user._id), issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web'
    })}`);
    if (key) headers.set('Idempotency-Key', key);
    if (body && !(body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(body);
    }
    return fetchLocal(`http://127.0.0.1:${server.address().port}/api${path}`, { method, body, headers });
  }

  const assistant = question => request('/public/hostel-assistant', { method: 'POST', body: { question } });
  const guide = await (await assistant('Are any rooms available?')).json();
  assert.equal(guide.mode, 'guide');
  assert.equal(guide.link.path, '/rooms');
  assert.equal(guide.facts.find(fact => fact.label === 'Female Hostel').value, '1 room · 3 beds available');
  const fees = await (await assistant('What are the hostel fees?')).json();
  assert.equal(fees.facts[0].value, 'LKR 500');
  assert.equal(providerRequests.length, 0);

  const details = { category: 'Other', subject: 'Wet ceiling', description: 'Water is leaking from the ceiling.' };
  const post = (body, key = randomUUID()) => request('/student/complaints', { user: student, method: 'POST', key, body });
  const legacy = await post(details);
  assert.equal(legacy.status, 201);
  const legacyId = (await legacy.json()).complaint.id;
  assert.equal((await request(`/complaints/${legacyId}/analysis`, { user: warden, method: 'POST' })).status, 409);

  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'brown' } }).png().toBuffer();
  function attachment(bytes, consent = true) {
    const body = new FormData();
    for (const [field, value] of Object.entries(details)) body.append(field, value);
    body.append('aiOptIn', String(consent));
    body.append('photo', new Blob([bytes], { type: 'image/png' }), 'damage.png');
    return body;
  }
  assert.equal((await post(attachment(Buffer.from('invalid image')))).status, 400);
  assert.equal((await post(attachment(Buffer.alloc(3 * 1024 * 1024 + 1)))).status, 413);

  process.env.OPENAI_API_KEY = 'mock-provider-key';
  const generatedReply = await (await assistant('Is there space right now?')).json();
  assert.equal(generatedReply.mode, 'ai');
  assert.equal(generatedReply.facts[1].value, '1 room · 3 beds available');
  assert.equal((await (await assistant('How can I register?')).json()).mode, 'guide');

  const key = randomUUID();
  const submitted = await post(attachment(png), key);
  assert.equal(submitted.status, 201);
  const complaint = (await submitted.json()).complaint;
  const replay = await post(attachment(png), key);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).complaint.id, complaint.id);
  assert.equal((await post(attachment(png, false), key)).status, 409);
  const photoUrl = `/complaints/${complaint.id}/photo`;
  const analysisUrl = `/complaints/${complaint.id}/analysis`;

  assert.equal((await request(photoUrl)).status, 401);
  for (const user of [peer, otherWarden]) {
    assert.equal((await request(photoUrl, { user })).status, 404);
  }
  for (const user of [student, warden, admin]) {
    const photo = await request(photoUrl, { user });
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('content-type'), 'image/jpeg');
    assert.equal(photo.headers.get('cache-control'), 'private, no-store');
    const metadata = await sharp(Buffer.from(await photo.arrayBuffer())).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.exif, undefined);
  }

  let saved;
  for (let attempt = 0; attempt < 40; attempt++) {
    saved = await MaintenanceComplaint.findById(complaint.id).lean();
    if (saved.aiAnalysis) break;
    await delay(50);
  }
  assert.equal(saved.aiAnalysis?.damage, 'Visible water staining.');
  const complaintRequests = providerRequests.filter(item => Array.isArray(item.messages[1].content));
  assert.equal(complaintRequests.length, 1);
  assert.match(complaintRequests[0].messages[1].content[1]?.image_url?.url ?? '', /^data:image\/jpeg;base64,/);
  assert.equal(complaintRequests[0].store, false);

  const review = { category: 'Cleaning', urgency: 'Normal', summary: 'Staff will inspect the ceiling.' };
  assert.equal((await request(analysisUrl, { user: student, method: 'PATCH', body: review })).status, 403);
  assert.equal((await request(analysisUrl, { user: otherWarden, method: 'PATCH', body: review })).status, 404);
  assert.equal((await request(analysisUrl, { user: warden, method: 'PATCH', body: review })).status, 200);
  const staff = (await (await request(`/warden/complaints?complaint=${complaint.id}`, { user: warden })).json()).complaints[0];
  assert.equal(staff.hasPhoto, true);
  assert.equal(staff.photo, undefined);
  assert.equal(staff.photoHash, undefined);
  assert.equal(staff.category, 'Other');
  assert.equal(staff.status, 'Pending');
  assert.equal(staff.aiReview.summary, review.summary);
  const owner = (await (await request(`/student/complaints?complaint=${complaint.id}`, { user: student })).json()).complaints[0];
  assert.equal(owner.hasPhoto, true);
  assert.equal(owner.photo, undefined);
  assert.equal(owner.aiAnalysis, undefined);
  assert.equal(owner.aiReview, undefined);
});
