import test from 'node:test';
import assert from 'node:assert/strict';
import ContactMessage from '../src/models/ContactMessage.js';

test('contact messages require valid content and retain a managed status', async () => {
  const message = new ContactMessage({
    fullName: '  A Student  ',
    email: 'STUDENT@example.com',
    subject: ' Room enquiry ',
    message: 'Please provide more information about room availability.'
  });
  await assert.doesNotReject(() => message.validate());
  assert.equal(message.fullName, 'A Student');
  assert.equal(message.email, 'student@example.com');
  assert.equal(message.subject, 'Room enquiry');
  assert.equal(message.status, 'New');
  assert.deepEqual(ContactMessage.schema.path('status').enumValues, ['New', 'Read', 'Resolved']);
});

test('contact message model rejects missing content and excessive field lengths', async () => {
  const empty = new ContactMessage({});
  const emptyErrors = await empty.validate().catch(error => error);
  for (const field of ['fullName', 'email', 'subject', 'message']) assert.ok(emptyErrors.errors[field]);
  const tooLong = new ContactMessage({
    fullName: 'Student',
    email: 'student@example.com',
    subject: 'Question',
    message: 'x'.repeat(3001)
  });
  const lengthErrors = await tooLong.validate().catch(error => error);
  assert.ok(lengthErrors.errors.message);
  const invalidEmail = new ContactMessage({
    fullName: 'Student',
    email: 'not-an-email',
    subject: 'Question',
    message: 'A valid length message.'
  });
  const emailErrors = await invalidEmail.validate().catch(error => error);
  assert.ok(emailErrors.errors.email);
});
