import test from 'node:test';
import assert from 'node:assert/strict';
import { announcementNotificationHref, complaintNotificationHref, contactMessageNotificationHref, messageNotificationHref, passwordResetRequestHref, paymentNotificationHref, portalNotificationHref, registrationNotificationHref, ruleNotificationHref } from '../src/portalMessageNavigation.js';

test('warden message notifications navigate to their exact conversation after refresh', () => {
  const href = messageNotificationHref({
    id: 'notice-warden',
    kind: 'student-warden-message',
    messageId: 'conversation-actual'
  }, 'warden');
  const url = new URL(href, 'https://hostel.example');
  assert.equal(url.pathname, '/warden/messages');
  assert.equal(url.searchParams.get('conversation'), 'conversation-actual');
  assert.equal(url.searchParams.get('notification'), 'notice-warden');
});

test('student reply notifications navigate to their exact conversation', () => {
  const href = messageNotificationHref({
    id: 'notice-student',
    kind: 'warden-message-reply',
    messageId: 'reply-thread'
  }, 'student');
  const url = new URL(href, 'https://hostel.example');
  assert.equal(url.pathname, '/student/messages');
  assert.equal(url.searchParams.get('conversation'), 'reply-thread');
  assert.equal(url.searchParams.get('notification'), 'notice-student');
});

test('unlinked or unknown notifications do not navigate to a guessed conversation', () => {
  assert.equal(messageNotificationHref({ kind: 'warden-message-reply', id: 'notice', messageId: 'thread' }, 'warden'), null);
  assert.equal(messageNotificationHref({ kind: 'warden-message-reply', id: 'notice' }, 'student'), null);
  assert.equal(messageNotificationHref({ kind: 'other', id: 'notice', messageId: 'conversation' }, 'warden'), null);
});

test('announcement notifications open the matching role dashboard and announcement', () => {
  const href = announcementNotificationHref({
    id: 'notice-announcement',
    announcementId: 'announcement-actual'
  }, 'warden');
  const url = new URL(href, 'https://hostel.example');
  assert.equal(url.pathname, '/warden/announcements');
  assert.equal(url.searchParams.get('announcement'), 'announcement-actual');
  assert.equal(url.searchParams.get('notification'), 'notice-announcement');
  assert.equal(portalNotificationHref({ kind: 'announcement', id: 'n', announcementId: 'a' }, 'student'), '/student/announcements?announcement=a&notification=n');
  assert.equal(announcementNotificationHref({ id: 'n', announcementId: 'a' }, 'other'), null);
});

test('complaint and payment notifications navigate to role-appropriate records', () => {
  const complaint = new URL(complaintNotificationHref({ id: 'notice-c', complaintId: 'complaint-1' }, 'student'), 'https://hostel.example');
  assert.equal(complaint.pathname, '/student/complaints');
  assert.equal(complaint.searchParams.get('complaint'), 'complaint-1');
  assert.equal(complaint.searchParams.get('notification'), 'notice-c');
  const payment = new URL(paymentNotificationHref({ id: 'notice-p', paymentId: 'payment-1' }, 'admin'), 'https://hostel.example');
  assert.equal(payment.pathname, '/admin/fees');
  assert.equal(payment.searchParams.get('payment'), 'payment-1');
  assert.equal(portalNotificationHref({ id: 'n', complaintId: 'c', kind: 'complaint-update' }, 'warden'), '/warden/complaints?complaint=c&notification=n');
});

test('registration, contact-message and hostel-rule notifications open their actual dashboards', () => {
  assert.equal(registrationNotificationHref({ id: 'notice-r', kind: 'student-registration', registrationId: 'reg-1' }, 'admin'), '/admin/registrations?registration=reg-1&notification=notice-r');
  assert.equal(registrationNotificationHref({ id: 'notice-a', kind: 'warden-application', registrationId: 'reg-2' }, 'warden'), '/warden/applications?registration=reg-2&notification=notice-a');
  assert.equal(contactMessageNotificationHref({ id: 'notice-m', contactMessageId: 'message-1' }, 'admin'), '/admin/contact-messages?message=message-1&notification=notice-m');
  assert.equal(ruleNotificationHref({ id: 'notice-rule', ruleId: 'rule-1' }, 'student'), '/student/hostel-rules?rule=rule-1&notification=notice-rule');
  assert.equal(portalNotificationHref({ id: 'notice-r', kind: 'warden-registration', registrationId: 'reg-3' }, 'admin'), '/admin/registrations?registration=reg-3&notification=notice-r');
});

test('password reset notifications are restricted to administrators', () => {
  const notice = { id: 'notice-reset', kind: 'password-reset-request', passwordResetRequestId: 'request-1' };
  assert.equal(passwordResetRequestHref(notice, 'admin'), '/admin/password-reset-requests?request=request-1&notification=notice-reset');
  assert.equal(portalNotificationHref(notice, 'student'), null);
  assert.equal(portalNotificationHref(notice, 'warden'), null);
});
