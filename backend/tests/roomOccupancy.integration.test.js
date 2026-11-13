import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { ensureRoomInventory, reconcileTypedRoomOccupancy, resetRoomInventoryInitializationForTests } from '../src/services/roomInventory.js';
import { readRoomAvailability } from '../src/services/roomAvailability.js';
import Hostel from '../src/models/Hostel.js';
import HostelVilla from '../src/models/HostelVilla.js';
import HostelRoom from '../src/models/HostelRoom.js';
import WardenRoom from '../src/models/WardenRoom.js';
import Allocation from '../src/models/Allocation.js';
import User from '../src/models/User.js';
import AuditLog from '../src/models/AuditLog.js';
import AnnualFeeObligation from '../src/models/AnnualFeeObligation.js';
import FeePayment from '../src/models/FeePayment.js';
import DemoFeeTransaction from '../src/models/DemoFeeTransaction.js';

test('room availability and allocation transactions in an isolated database', {
  skip: !process.env.MONGODB_TEST_URI && 'MONGODB_TEST_URI unavailable; real occupancy/concurrency behavior unverified',
  timeout: 120000
}, async t => {
  const dbName = `room_occupancy_test_${crypto.randomBytes(8).toString('hex')}`;
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  let server;
  try {
    await mongoose.connect(process.env.MONGODB_TEST_URI, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000 });
    assert.equal(mongoose.connection.name, dbName);
    for (const model of [Hostel, HostelVilla, HostelRoom, WardenRoom, Allocation, User, AuditLog, AnnualFeeObligation, FeePayment, DemoFeeTransaction]) await model.createCollection();
    await Allocation.createIndexes();
    await AnnualFeeObligation.createIndexes();
    const admin = await User.create({
      fullName: 'Isolated Room Admin', registrationNumber: 'TEST/ROOM/ADMIN', email: 'room-admin@example.test',
      phone: '+94770000000', address: 'Temporary fixture', passwordHash: 'unused-fixture-hash',
      role: 'admin', status: 'Approved', isActive: true
    });
    const cookie = `seusl_session=${jwt.sign({ role: 'admin', ver: 0 }, process.env.JWT_SECRET, {
      subject: String(admin._id), issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web', expiresIn: '5m'
    })}`;
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function request(path, method = 'GET', body) {
      const response = await fetch(base + path, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, body: await response.json() };
    }
    await t.test('public reads of an empty inventory do not provision it', async () => {
      assert.equal((await request('/public/rooms')).status, 503);
      await request('/public/wardens/contact-options');
      assert.equal(await HostelRoom.countDocuments(), 0);
      assert.equal(await WardenRoom.countDocuments(), 0);
    });
    resetRoomInventoryInitializationForTests();
    await ensureRoomInventory(); // Explicit fixture provisioning, never an HTTP side effect.
    assert.equal(await HostelRoom.countDocuments(), 1900);
    assert.equal((await HostelRoom.aggregate([{ $group: { _id: null, beds: { $sum: '$capacity' } } }]))[0].beds, 6850);
    assert.equal(await WardenRoom.countDocuments(), 10);

    let serial = 0;
    async function student(room, approved = false) {
      serial += 1;
      return User.create({
        fullName: `Room Student ${serial}`, registrationNumber: `TEST/ROOM/${serial}`, email: `room-${serial}@example.test`,
        phone: '+94770000000', address: 'Temporary fixture', passwordHash: 'unused-fixture-hash',
        gender: room.hostelType === 'male' ? 'Male' : 'Female', hostelType: room.hostelType, role: 'student',
        status: approved ? 'Approved' : 'Pending Approval', isActive: approved,
        studentRegistration: { hostelType: room.hostelType, preferredVilla: room.villa, preferredRoom: room.roomId }
      });
    }
    const approve = user => request(`/admin/registrations/${user._id}/review`, 'PATCH', { status: 'Approved' });

    await t.test('competing final-bed approvals commit one allocation and matching occupancy', async () => {
      const room = await HostelRoom.findOne({ hostelType: 'male', roomType: 'Single' }).lean();
      const students = await Promise.all([student(room), student(room)]);
      const outcomes = await Promise.all(students.map(approve));
      assert.deepEqual(outcomes.map(result => result.status).sort(), [200, 409]);
      const active = await Allocation.find({ room: room._id, status: 'Active' }).lean();
      assert.equal(active.length, 1);
      assert.equal(active[0].bedNumber, 'B1');
      assert.equal((await HostelRoom.findById(room._id)).occupiedBeds, 1);
      assert.equal((await readRoomAvailability({ roomId: room.roomId }))[0].availableBeds, 0);
      await assert.rejects(Allocation.create({ ...active[0], _id: new mongoose.Types.ObjectId(), student: new mongoose.Types.ObjectId() }), { code: 11000 });
    });

    await t.test('approval and approved-student reconciliation share transactional bed protection', async () => {
      const room = await HostelRoom.findOne({ hostelType: 'female', roomType: 'Quad' }).lean();
      const pending = await student(room), approved = await student(room, true);
      const outcomes = await Promise.all([approve(pending), request(`/admin/students/${approved._id}/reconcile-allocation`, 'POST', {})]);
      assert.deepEqual(outcomes.map(result => result.status), [200, 200]);
      const active = await Allocation.find({ room: room._id, status: 'Active' }).lean();
      assert.equal(active.length, 2);
      assert.equal(new Set(active.map(item => item.bedNumber)).size, 2);
      assert.equal((await HostelRoom.findById(room._id)).occupiedBeds, 2);
      assert.equal(await AnnualFeeObligation.countDocuments({ student: { $in: [pending._id, approved._id] } }), 2);
      assert.equal((await request(`/admin/students/${approved._id}/reconcile-allocation`, 'POST', {})).status, 409);
      const released = await request(`/admin/students/${approved._id}/remove`, 'PATCH', {});
      assert.equal(released.status, 200);
      assert.equal(await Allocation.countDocuments({ student: approved._id, status: 'Released' }), 1);
      assert.equal((await HostelRoom.findById(room._id)).occupiedBeds, 1);
    });

    await t.test('reads report drift and uncertain allocations without rewriting any records', async () => {
      const room = await HostelRoom.findOne({ hostelType: 'female', roomType: 'Double' }).lean();
      // Fixture corruption only inside this generated database.
      const user = await student(room, true);
      await Allocation.collection.insertOne({
        student: user._id, room: room._id, roomId: room.roomId, villa: room.villa,
        status: 'Active', bedNumber: 'B1' // Missing legacy section is ambiguous.
      });
      const staff = await WardenRoom.findOne();
      await WardenRoom.updateOne({ _id: staff._id }, { $set: { active: false } });
      const before = {
        rooms: await HostelRoom.find().sort({ roomId: 1 }).lean(),
        allocations: await Allocation.find().sort({ _id: 1 }).lean(),
        staff: await WardenRoom.find().sort({ _id: 1 }).lean()
      };
      const records = (await request('/admin/rooms')).body.rooms;
      const diagnostic = records.find(item => item.roomId === room.roomId);
      assert.equal(diagnostic.availableBeds, 0);
      assert.equal(diagnostic.availabilityUncertain, true);
      assert.ok(diagnostic.occupancyIssues.includes('AMBIGUOUS_ALLOCATION'));
      assert.ok(!(await request('/public/rooms')).body.rooms.some(item => item.roomId === room.roomId));
      await request('/public/wardens/contact-options');
      await request('/admin/dashboard/summary');
      assert.ok((await reconcileTypedRoomOccupancy()).some(item => item.roomId === room.roomId));
      assert.deepEqual(await HostelRoom.find().sort({ roomId: 1 }).lean(), before.rooms);
      assert.deepEqual(await Allocation.find().sort({ _id: 1 }).lean(), before.allocations);
      assert.deepEqual(await WardenRoom.find().sort({ _id: 1 }).lean(), before.staff);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName && /^room_occupancy_test_[a-f0-9]{16}$/.test(dbName)) await mongoose.connection.db.dropDatabase();
    } finally {
      await mongoose.disconnect();
      resetRoomInventoryInitializationForTests();
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  }
});
