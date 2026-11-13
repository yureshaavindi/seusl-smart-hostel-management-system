import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import User from '../src/models/User.js';
import HostelVilla from '../src/models/HostelVilla.js';
import HostelRule from '../src/models/HostelRule.js';
import Allocation from '../src/models/Allocation.js';
import PortalNotification from '../src/models/PortalNotification.js';

test('Warden rule authorization and student visibility in an isolated database', {
  skip: !process.env.MONGODB_TEST_URI && 'MONGODB_TEST_URI unavailable; real database authorization behavior unverified',
  timeout: 120000
}, async t => {
  const dbName = `warden_rule_test_${crypto.randomBytes(8).toString('hex')}`;
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
  let server;
  try {
    // Only a generated database on the explicit test connection; no .env,
    // application-URI fallback, existing-index changes, or account repairs.
    await mongoose.connect(process.env.MONGODB_TEST_URI, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000 });
    assert.equal(mongoose.connection.name, dbName);
    for (const model of [User, HostelVilla, HostelRule, Allocation, PortalNotification]) await model.createCollection();
    await HostelVilla.create([
      { hostelType: 'female', name: 'Villa 1', genderCategory: 'girls' },
      { hostelType: 'female', name: 'Villa 2', genderCategory: 'girls' },
      { hostelType: 'male', name: 'Villa 1', genderCategory: 'boys' }
    ]);
    let serial = 0;
    async function account(fields) {
      serial += 1;
      return User.create({ fullName: `Rule Fixture ${serial}`, registrationNumber: `TEST/RULE/${serial}`,
        email: `rule-${serial}@example.test`, phone: '+94770000000', address: 'Temporary fixture',
        passwordHash: 'unused-fixture-hash', gender: 'Female', status: 'Approved', isActive: true,
        role: 'warden', hostelType: 'female', assignedVilla: 'Villa 1', ...fields });
    }
    const admin = await account({ role: 'admin', assignedVilla: undefined });
    const warden = await account({});
    const student = await account({ role: 'student', assignedVilla: undefined });
    const otherStudent = await account({ role: 'student', assignedVilla: undefined });
    for (const [user, villa] of [[student, 'Villa 1'], [otherStudent, 'Villa 2']]) await Allocation.create({
      student: user._id, hostelType: 'female', room: new mongoose.Types.ObjectId(), roomId: `F-${villa}-fixture`,
      villa, floor: 1, roomNumber: '001', bedNumber: 'B1', allocatedBy: admin._id
    });
    server = createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    async function request(user, method = 'GET', body, ruleId) {
      const cookie = `seusl_session=${jwt.sign({ role: user.role, ver: 0 }, process.env.JWT_SECRET, {
        subject: String(user._id), issuer: 'seusl-hostel-api', audience: 'seusl-hostel-web', expiresIn: '5m'
      })}`;
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/hostel-rules${ruleId ? `/${ruleId}` : ''}`, {
        method, headers: { cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
      });
      return { status: response.status, body: await response.json() };
    }
    const content = { title: 'Quiet hours', description: 'Respect quiet hours after ten.', category: 'Conduct' };
    let ownedRule;
    await t.test('a valid Warden manages only their own villa rule and notifies only that villa', async () => {
      const created = await request(warden, 'POST', content);
      assert.equal(created.status, 201);
      ownedRule = created.body.rule;
      assert.equal(ownedRule.hostelType, 'female');
      assert.equal(ownedRule.villa, 'Villa 1');
      const notices = await PortalNotification.find({ rule: ownedRule._id }).lean();
      assert.equal(notices.length, 1);
      assert.equal(String(notices[0].recipient), String(student._id));
      assert.equal((await request(warden, 'PATCH', { description: 'Updated local rule.' }, ownedRule._id)).status, 200);
    });

    await t.test('invalid legacy assignments cannot read, create, edit or delete rules and are not repaired', async () => {
      for (const fields of [{ assignedVilla: null }, { assignedVilla: undefined }, { assignedVilla: 'Villa 9' }, { gender: 'Male' }, { hostelType: 'male', assignedVilla: 'Villa 2' }]) {
        const document = { _id: new mongoose.Types.ObjectId(), fullName: 'Legacy test Warden', registrationNumber: 'TEST/LEGACY',
          role: 'warden', gender: 'Female', hostelType: 'female', assignedVilla: 'Villa 1', status: 'Approved', isActive: true, ...fields };
        if (document.assignedVilla === undefined) delete document.assignedVilla;
        await User.collection.insertOne(document);
        const before = await User.collection.findOne({ _id: document._id });
        const originalRules = await HostelRule.find().sort({ _id: 1 }).lean();
        for (const [method, body, ruleId] of [['GET'], ['POST', content], ['PATCH', { title: 'Unauthorized change' }, ownedRule._id], ['DELETE', undefined, ownedRule._id]]) {
          assert.equal((await request(document, method, body, ruleId)).status, 403);
        }
        assert.deepEqual(await User.collection.findOne({ _id: document._id }), before);
        assert.deepEqual(await HostelRule.find().sort({ _id: 1 }).lean(), originalRules);
      }
    });

    await t.test('Admin scopes, cross-villa denials and student visibility are preserved', async () => {
      const scopes = [
        { hostelType: null, villa: null }, { hostelType: 'female', villa: null },
        { hostelType: 'female', villa: 'Villa 1' }, { hostelType: 'female', villa: 'Villa 2' },
        { hostelType: 'male', villa: null }, { hostelType: 'female', villa: 'Villa 1', published: false }
      ];
      const adminRules = [];
      for (const scope of scopes) {
        const result = await request(admin, 'POST', { ...content, ...scope });
        assert.equal(result.status, 201); adminRules.push(result.body.rule);
      }
      for (const scope of [{ villa: null }, { hostelType: null }, { villa: 'Villa 2' }, { hostelType: 'male' }]) {
        assert.equal((await request(warden, 'POST', { ...content, ...scope })).status, 403);
      }
      for (const target of [adminRules[0], adminRules[3], adminRules[4]]) {
        assert.equal((await request(warden, 'PATCH', { title: 'Unauthorized change' }, target._id)).status, 403);
        assert.equal((await request(warden, 'DELETE', undefined, target._id)).status, 403);
      }
      const visible = (await request(student)).body.rules;
      assert.deepEqual(new Set(visible.map(rule => rule._id)), new Set([ownedRule._id, ...adminRules.slice(0, 3).map(rule => rule._id)]));
      assert.equal((await request(student, 'POST', content)).status, 403);
      assert.equal((await request(admin, 'PATCH', { description: 'Updated global rule.' }, adminRules[0]._id)).status, 200);
      assert.equal((await request(admin, 'DELETE', undefined, adminRules[0]._id)).status, 200);
      assert.equal((await request(warden, 'DELETE', undefined, ownedRule._id)).status, 200);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName && /^warden_rule_test_[a-f0-9]{16}$/.test(dbName)) await mongoose.connection.db.dropDatabase();
    } finally {
      await mongoose.disconnect();
      if (previousSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = previousSecret;
    }
  }
});
