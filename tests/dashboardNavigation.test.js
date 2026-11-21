import test from 'node:test';
import assert from 'node:assert/strict';
import { canNavigateToDashboardPage, dashboardMenuLabels } from '../src/dashboardNavigation.js';

test('student menu keeps student tools and omits room directory and applications', () => {
  assert.deepEqual(dashboardMenuLabels.Student, [
    'Overview', 'My Allocation', 'Complaints', 'Fee Records', 'Contact My Warden', 'Announcements',
    'Emergency Help', 'Hostel Rules', 'My Profile', 'Logout'
  ]);
  assert.equal(canNavigateToDashboardPage('Student', 'Hostels & Rooms'), false);
  assert.equal(canNavigateToDashboardPage('Student', 'Applications'), false);
  assert.equal(canNavigateToDashboardPage('Student', 'My Applications'), false);
  assert.equal(canNavigateToDashboardPage('Student', 'New Application'), false);
  for (const page of ['Overview', 'My Allocation', 'Complaints', 'Fee Records', 'Contact My Warden', 'Announcements', 'My Profile']) {
    assert.equal(canNavigateToDashboardPage('Student', page), true, `${page} remains available to students`);
  }
  assert.equal(canNavigateToDashboardPage('Student', 'Contact Hostel Office'), false);
  assert.ok(dashboardMenuLabels.Warden.includes('Contact Hostel Office'));
  assert.equal(dashboardMenuLabels.Admin.includes('My Profile'), true);
  assert.equal(dashboardMenuLabels.Admin.includes('Registration Number Requests'), true);
  assert.equal(canNavigateToDashboardPage('Student', 'Registration Number Requests'), false);
  assert.equal(canNavigateToDashboardPage('Warden', 'Registration Number Requests'), false);
});

test('warden menu retains room and application management without admin pages', () => {
  assert.ok(dashboardMenuLabels.Warden.includes('Hostels & Rooms'));
  assert.ok(dashboardMenuLabels.Warden.includes('Applications'));
  for (const page of ['Hostels & Rooms', 'Applications', 'Allocations', 'Students', 'Student Messages', 'My Profile']) {
    assert.equal(canNavigateToDashboardPage('Warden', page), true);
  }
  for (const page of ['Registrations', 'Users', 'Settings', 'Reports']) {
    assert.equal(canNavigateToDashboardPage('Warden', page), false);
  }
});

test('central administrator retains management pages for both hostels', () => {
  for (const page of ['Registrations', 'Hostels & Rooms', 'Applications', 'Allocations', 'Users', 'Reports', 'Settings', 'Reconciliation', 'Contact Messages']) {
    assert.equal(canNavigateToDashboardPage('Admin', page), true);
  }
  assert.equal(canNavigateToDashboardPage('Admin', 'New Application'), false);
  assert.equal(canNavigateToDashboardPage('Student', 'Contact Messages'), false);
  assert.equal(canNavigateToDashboardPage('Warden', 'Contact Messages'), false);
});
