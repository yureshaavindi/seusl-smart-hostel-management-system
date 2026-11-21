import test from 'node:test';
import assert from 'node:assert/strict';
import { validateNumberChange, validatePasswordChange, validateProfile, profileFieldErrors } from '../src/profileValidation.js';
import { canNavigateToDashboardPage } from '../src/dashboardNavigation.js';
import { portalNotificationHref } from '../src/portalMessageNavigation.js';

test('profile fields retain existing rules and all roles can access their own profile', () => {
  const valid = { fullName: 'Test User', email: 'user@gmail.com', phone: '+94770000000', address: 'Test address' };
  for (const [role, menu] of [['student', 'Student'], ['warden', 'Warden'], ['admin', 'Admin']]) {
    assert.deepEqual(validateProfile(valid, role), {});
    assert.deepEqual(Object.keys(validateProfile({}, role)), ['fullName','email','phone','address']);
    assert.equal(canNavigateToDashboardPage(menu, 'My Profile'), true);
  }
  assert.ok(validateProfile({ ...valid, email: 'user@example.com' }, 'student').email);
  assert.deepEqual(validateProfile({ ...valid, email: 'user@example.com' }, 'warden'), {});
  assert.ok(validateProfile({ ...valid, fullName: 'x'.repeat(121), address: 'x'.repeat(501) }, 'admin').fullName);
});

test('password validation keeps current credentials unchanged and enforces confirmation/UTF-8 boundaries', () => {
  const form = { currentPassword: 'é'.repeat(40), newPassword: 'Aa1' + '😀'.repeat(17) + 'x', confirmPassword: 'Aa1' + '😀'.repeat(17) + 'x' };
  assert.deepEqual(validatePasswordChange(form), {});
  assert.ok(validatePasswordChange({ ...form, newPassword: form.newPassword + 'x' }).newPassword);
  assert.ok(validatePasswordChange({ ...form, confirmPassword: 'mismatch' }).confirmPassword);
  assert.deepEqual(Object.keys(validatePasswordChange({})), ['currentPassword', 'newPassword', 'confirmPassword']);
});

test('registration requests use configured Student rules and enforce Warden assignments; Admins require reauthentication', () => {
  const student = { role: 'student', registrationNumber: 'SEU/IS/21/ICT/001' };
  assert.deepEqual(validateNumberChange({ registrationNumber: 'SEU/IS/21/ICT/002', reason: 'Correct typo' }, student), {});
  assert.ok(validateNumberChange({ registrationNumber: student.registrationNumber, reason: 'Correct typo' }, student).registrationNumber);
  assert.ok(validateNumberChange({ registrationNumber: 'SEU/IS/21/ICT/002', reason: '' }, student).reason);
  assert.deepEqual(validateNumberChange({ registrationNumber: 'CUSTOM-123', reason: 'Correct typo' }, { ...student, registrationNumberPattern: { source: '^CUSTOM-\\d{3}$', flags: 'i' } }), {});
  const warden = { role: 'warden', hostelType: 'female', assignedVilla: 'Villa 1', registrationNumber: 'SW/F/V1/01' };
  assert.deepEqual(validateNumberChange({ registrationNumber: 'SW/F/V1/02', reason: 'Correct typo' }, warden), {});
  assert.ok(validateNumberChange({ registrationNumber: 'SW/M/V1/02', reason: 'Correct typo' }, warden).registrationNumber);
  assert.ok(validateNumberChange({ registrationNumber: 'SW/F/V2/02', reason: 'Correct typo' }, warden).registrationNumber);
  assert.ok(validateNumberChange({ registrationNumber: 'ADMIN/NEW' }, { role: 'admin' }).currentPassword);
  assert.deepEqual(validateNumberChange({ registrationNumber: 'ADMIN/NEW', currentPassword: 'TestPassword1' }, { role: 'admin' }), {});
});

test('field errors and notifications retain their account/role context', () => {
  assert.deepEqual(profileFieldErrors({ status: 400, fieldErrors: { requestedRegistrationNumber: ['This registration number is unavailable.'], currentPassword: 'Current password is incorrect.' } }, { requestedRegistrationNumber: 'registrationNumber' }), { registrationNumber: 'This registration number is unavailable.', currentPassword: 'Current password is incorrect.' });
  const item = { id: 'notice', kind: 'registration-number-change', registrationNumberChangeRequestId: 'request' };
  assert.equal(portalNotificationHref(item, 'student'), '/student/profile');
  assert.equal(portalNotificationHref(item, 'warden'), '/warden/profile');
  assert.equal(portalNotificationHref(item, 'admin'), '/admin/registration-number-requests');
  assert.equal(portalNotificationHref(item, 'unknown'), null);
});
