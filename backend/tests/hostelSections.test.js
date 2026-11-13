import test from 'node:test';
import assert from 'node:assert/strict';
import { configuredGenderForHostel, hostelTypeForGender, isHostelPolicyCompatible } from '../src/services/hostelSections.js';

test('gender maps to one canonical hostel section and unsupported genders stay unassigned', () => {
  assert.equal(hostelTypeForGender('Male'), 'male');
  assert.equal(hostelTypeForGender('Female'), 'female');
  assert.equal(hostelTypeForGender('Other'), null);
  assert.equal(hostelTypeForGender(undefined), null);
});

test('a student or warden section must match its configured villa gender policy', () => {
  const maleVilla = { hostelType: 'male', genderCategory: 'boys' };
  const femaleVilla = { hostelType: 'female', genderCategory: 'girls' };
  assert.equal(configuredGenderForHostel('male'), 'boys');
  assert.equal(configuredGenderForHostel('female'), 'girls');
  assert.equal(isHostelPolicyCompatible(maleVilla, 'male', 'Male'), true);
  assert.equal(isHostelPolicyCompatible(femaleVilla, 'female', 'Female'), true);
  assert.equal(isHostelPolicyCompatible(maleVilla, 'male', 'Female'), false);
  assert.equal(isHostelPolicyCompatible(femaleVilla, 'male', 'Male'), false);
});
