import test from 'node:test';
import assert from 'node:assert/strict';
import { adminDirectoryFilters } from '../src/adminDirectoryFilters.js';

test('dashboard directory presets select the live student or warden view', () => {
  assert.deepEqual(adminDirectoryFilters({ role: 'student', status: 'all' }), {
    role: 'student', status: 'all', hostelType: 'all'
  });
  assert.deepEqual(adminDirectoryFilters({ role: 'warden', status: 'Approved', hostelType: 'female' }), {
    role: 'warden', status: 'Approved', hostelType: 'female'
  });
  assert.deepEqual(adminDirectoryFilters(), { role: 'student', status: 'all', hostelType: 'all' });
});
