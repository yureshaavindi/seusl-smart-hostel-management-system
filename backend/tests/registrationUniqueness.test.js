import test from 'node:test';
import assert from 'node:assert/strict';
import User from '../src/models/User.js';

test('user registration numbers are normalized and unique across every account status and role', () => {
  const index = User.schema.indexes().find(([keys, options]) => keys.registrationNumber === 1 && options.unique === true);
  assert.ok(index, 'MongoDB must enforce unique registration numbers across the User collection');

  const student = new User({
    fullName: 'Pending Student', registrationNumber: ' seu/test/26/001 ', email: 'student@example.test',
    phone: '+94770000000', address: 'Test address', gender: 'Female', role: 'student', hostelType: 'female',
    status: 'Pending Approval', passwordHash: 'hash'
  });
  assert.equal(student.registrationNumber, 'SEU/TEST/26/001');

  const rejectedWarden = new User({
    fullName: 'Rejected Warden', registrationNumber: 'SEU/TEST/26/001', email: 'warden@example.test',
    phone: '+94770000001', address: 'Test address', gender: 'Male', role: 'warden', hostelType: 'male',
    assignedVilla: 'Villa 1', status: 'Rejected', passwordHash: 'hash'
  });
  assert.equal(rejectedWarden.registrationNumber, student.registrationNumber);
  assert.equal(User.schema.path('registrationNumber').options.uppercase, true);
  assert.equal(User.schema.path('registrationNumber').options.trim, true);
});
