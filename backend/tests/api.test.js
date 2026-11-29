import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, sanitizeErrorStack } from '../src/app.js';

let server;
let baseUrl;
test.before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test('health reports API availability without requiring an Atlas URI', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.status, 'ok');
});

test('error stack logging redacts complaint payloads and MongoDB credentials', () => {
  const error = new Error('Failure for private complaint text and mongodb+srv://private-user:private-pass@cluster.example/db');
  const stack = sanitizeErrorStack(error, {
    body: { description: 'private complaint text', registrationNumber: 'SEU/TEST/1234' }
  });
  assert.match(stack, /Error: Failure for \[redacted\]/);
  assert.match(stack, /\[MongoDB URI redacted\]/);
  assert.doesNotMatch(stack, /private complaint text|private-user|private-pass|SEU\/TEST\/1234/);
});


test('registration and login reject incomplete payloads before database access', async () => {
  for (const path of ['/api/auth/register/student', '/api/auth/register/warden', '/api/auth/login']) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });

    assert.equal(response.status, 400, path);
  }
});

test('admin-approved password recovery validates request details and keeps admin recovery separate', async () => {
  const mismatchedRequest = await fetch(`${baseUrl}/api/auth/password-reset-requests`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      role: 'student', registrationNumber: 'SEU/IS/21/ICT/001', newPassword: 'newpassword123', confirmPassword: 'differentpassword'
    })
  });
  assert.equal(mismatchedRequest.status, 400);
  const blockedAdminRequest = await fetch(`${baseUrl}/api/auth/password-reset-requests`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'admin', registrationNumber: 'ADMIN/TEST', newPassword: 'newpassword123', confirmPassword: 'newpassword123' })
  });
  assert.equal(blockedAdminRequest.status, 400);
  const validRequestWithoutDatabase = await fetch(`${baseUrl}/api/auth/password-reset-requests`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'student', registrationNumber: 'SEU/IS/21/ICT/001', newPassword: 'newpassword123', confirmPassword: 'newpassword123' })
  });
  assert.equal(validRequestWithoutDatabase.status, 503);
  const unconfiguredAdminRecovery = await fetch(`${baseUrl}/api/auth/admin-recovery/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationNumber: 'ADMIN/TEST', recoveryKey: 'a'.repeat(32) })
  });
  assert.equal(unconfiguredAdminRecovery.status, 503);
  const unauthenticatedChange = await fetch(`${baseUrl}/api/auth/change-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword: 'SomePassword123', newPassword: 'AnotherPassword123' })
  });
  assert.equal(unauthenticatedChange.status, 401);
  const invalidReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resetAuthorization: 'short', newPassword: 'newpassword123' })
  });
  assert.equal(invalidReset.status, 400);
});

test('contact message submissions validate fields before database access', async () => {
  const empty = await fetch(`${baseUrl}/api/contact-messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(empty.status, 400);
  const invalidEmail = await fetch(`${baseUrl}/api/contact-messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Test Sender', email: 'not-an-email', subject: 'Enquiry', message: 'A valid message body.' })
  });
  assert.equal(invalidEmail.status, 400);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const invalid = await fetch(`${baseUrl}/api/contact-messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    assert.equal(invalid.status, 400);
  }
  const rateLimited = await fetch(`${baseUrl}/api/contact-messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(rateLimited.status, 429);
});

test('public warden lookup validates selection before database access', async () => {
  for (const [query, expected] of [
    ['hostelType=other&villa=1', /hostelType must be male or female/],
    ['hostelType=female&villa=6', /villa must be a number from 1 to 5/],
    ['hostelType=female&villa=Villa%201', /villa must be a number from 1 to 5/]
  ]) {
    const response = await fetch(`${baseUrl}/api/public/wardens/contact?${query}`);
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.match(body.message, expected);
  }
});

test('public rooms and fees report database downtime before querying inventory', async () => {
  for (const path of ['/api/public/rooms', '/api/public/payment-settings']) {
    const response = await fetch(baseUrl + path);
    assert.equal(response.status, 503, path);
    assert.equal((await response.json()).code, 'DATABASE_UNAVAILABLE');
  }
});

test('login reports database unavailability as a retryable service error', async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'admin', registrationNumber: 'ADMIN/TEST', password: 'test-password' })
  });
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.code, 'DATABASE_UNAVAILABLE');
  assert.equal(body.message.includes('password'), false);
});

test('student and warden registration cannot choose the opposite hostel section', async () => {
  const responses = await Promise.all([
    fetch(`${baseUrl}/api/auth/register/student`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      fullName: 'Test Student', registrationNumber: 'SEU/IS/21/ICT/001', gender: 'Male', hostelType: 'female', preferredVilla: 'Villa 1', preferredRoom: 'F-V1-F1-R001', phone: '+94770000001', address: 'Test address', email: 'student@example.com', password: 'ValidPass123', confirmPassword: 'ValidPass123', rulesAccepted: true
    }) }),
    fetch(`${baseUrl}/api/auth/register/warden`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      fullName: 'Test Warden', registrationNumber: 'SW/F/V1/01', gender: 'Male', hostelType: 'female', assignedVilla: 'Villa 1', phone: '+94770000002', address: 'Test address', email: 'warden@example.com', password: 'ValidPass123', confirmPassword: 'ValidPass123'
    }) })
  ]);
  assert.deepEqual(responses.map(response => response.status), [400, 400]);
});

test('admin registration, hostel, fee, payment settings, and contact message routes require an authenticated session', async () => {
  for (const path of ['/api/admin/registrations', '/api/admin/users', '/api/admin/students/reconciliation', '/api/admin/hostels', '/api/admin/hostels/male/Villa%201', '/api/admin/students', '/api/admin/rooms', '/api/admin/allocations', '/api/admin/complaints', '/api/admin/dashboard/summary', '/api/admin/fees', '/api/admin/fees/demo-transactions', '/api/admin/payment-settings', '/api/admin/contact-messages', '/api/admin/password-reset-requests', '/api/admin/contact-messages/not-an-id/status']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 401, path);
  }
  const updateSettings = await fetch(`${baseUrl}/api/admin/payment-settings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      academicYear: '2026/2027', hostelType: 'female', villa: 'Villa 1', roomType: 'Quad', annualRoomFee: 2000
    })
  });
  assert.equal(updateSettings.status, 401);
  const update = await fetch(`${baseUrl}/api/admin/contact-messages/not-an-id/status`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'Resolved' })
  });
  assert.equal(update.status, 401);
  const wardenContactUpdate = await fetch(`${baseUrl}/api/admin/users/not-an-id/warden-contact`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({})
  });
  assert.equal(wardenContactUpdate.status, 401);
  const remove = await fetch(`${baseUrl}/api/admin/contact-messages/not-an-id`, { method: 'DELETE' });
  assert.equal(remove.status, 401);
});

test('student fee, complaints, messaging, notifications, profiles, and announcement endpoints require authentication', async () => {
  for (const path of ['/api/student/allocation', '/api/student/dashboard', '/api/student/complaints', '/api/student/fees', '/api/student/messages', '/api/warden/students', '/api/warden/rooms', '/api/warden/fees', '/api/warden/dashboard/summary', '/api/warden/profile', '/api/warden/complaints', '/api/warden/messages', '/api/admin/complaints', '/api/notifications', '/api/announcements', '/api/hostel-rules']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 401, path);
  }
  const paymentSubmission = await fetch(`${baseUrl}/api/student/fees/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(paymentSubmission.status, 401, 'student payment submission requires authentication');
  const cashPayment = await fetch(`${baseUrl}/api/warden/fees/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(cashPayment.status, 401, 'cash payments require an authenticated warden');
  const demoPayment = await fetch(`${baseUrl}/api/student/fees/demo-transactions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: 500 }) });
  assert.equal(demoPayment.status, 401, 'demo payment initiation requires an authenticated student');
  const demoCompletion = await fetch(`${baseUrl}/api/student/fees/demo-transactions/DEMO-TEST/complete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ outcome: 'Success' }) });
  assert.equal(demoCompletion.status, 401, 'demo payment completion requires an authenticated student');
  const studentMessage = await fetch(`${baseUrl}/api/student/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subject: 'Test', message: 'Test message' }) });
  assert.equal(studentMessage.status, 401, 'student messages require an authenticated student');
  const wardenReply = await fetch(`${baseUrl}/api/warden/messages/not-an-id/replies`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Test reply' }) });
  assert.equal(wardenReply.status, 401, 'warden replies require an authenticated warden');
  const studentMessageRead = await fetch(`${baseUrl}/api/student/messages/not-an-id/read`, { method: 'PATCH' });
  assert.equal(studentMessageRead.status, 401, 'student message reads require an authenticated student');
  const markMessageRead = await fetch(`${baseUrl}/api/warden/messages/not-an-id/read`, { method: 'PATCH' });
  assert.equal(markMessageRead.status, 401, 'marking a student message as read requires an authenticated warden');
  const notificationRead = await fetch(`${baseUrl}/api/notifications/not-an-id/read`, { method: 'PATCH' });
  assert.equal(notificationRead.status, 401, 'notification reads require an authenticated recipient');
  for (const [path, method] of [
    ['/api/warden/profile', 'PATCH'],
    ['/api/student/messages/not-an-id', 'DELETE'],
    ['/api/warden/messages/not-an-id', 'DELETE'],
    ['/api/announcements', 'POST'],
    ['/api/announcements/not-an-id', 'PATCH'],
    ['/api/announcements/not-an-id', 'DELETE'],
    ['/api/notifications/read-all', 'PATCH'],
    ['/api/notifications/clear', 'DELETE'],
    ['/api/student/complaints', 'POST'],
    ['/api/warden/complaints/not-an-id/status', 'PATCH'],
    ['/api/admin/complaints/not-an-id/status', 'PATCH']
  ]) {
    const response = await fetch(`${baseUrl}${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    assert.equal(response.status, 401, `${method} ${path}`);
  }
});

test('admin allocation listing is read-only; manual allocation writes are removed', async () => {
  const response = await fetch(`${baseUrl}/api/allocations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(response.status, 404);
});

test('unknown API paths return a JSON 404', async () => {
  const response = await fetch(`${baseUrl}/api/not-a-route`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).success, false);
});
