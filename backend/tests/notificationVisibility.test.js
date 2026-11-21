import test from 'node:test';
import assert from 'node:assert/strict';
import { isVisibleRegistrationNotification } from '../src/services/notificationVisibility.js';

test('registration notifications remain visible only while the registration is pending', () => {
  const statuses = new Map([['pending-id', 'Pending Approval'], ['approved-id', 'Approved'], ['rejected-id', 'Rejected']]);
  assert.equal(isVisibleRegistrationNotification({ registration: 'pending-id' }, statuses), true);
  assert.equal(isVisibleRegistrationNotification({ registration: 'approved-id' }, statuses), false);
  assert.equal(isVisibleRegistrationNotification({ registration: 'rejected-id' }, statuses), false);
  assert.equal(isVisibleRegistrationNotification({ registration: 'missing-id' }, statuses), false);
  assert.equal(isVisibleRegistrationNotification({ kind: 'announcement' }, statuses), true);
});
