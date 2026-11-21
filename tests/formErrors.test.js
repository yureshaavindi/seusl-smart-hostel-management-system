import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRequest } from '../src/api/client.js';
import { fieldMessages, formErrorMessage, NETWORK_ERROR, SERVER_ERROR, serverFieldErrors } from '../src/formErrors.js';
import { validateLogin, validateRecovery } from '../src/authValidation.js';
import { validateRegistration, registrationServerErrors } from '../src/registrationValidation.js';

test('registration required messages use the requested field-specific wording', () => {
  const errors = validateRegistration({});
  for (const key of ['name','reg','gender','villa','phone','address','email','password','confirmPassword','rulesAccepted']) assert.equal(errors[key], fieldMessages[key]);
});

test('auth and recovery preserve distinct existing password and identifier policies', () => {
  assert.deepEqual(Object.keys(validateLogin({})), ['registrationNumber','password']);
  assert.deepEqual(validateLogin({ registrationNumber: 'legacy-identifier', password: 'legacy' }), {});
  const form = { role: 'student', registrationNumber: 'registered-id', newPassword: 'abcdefgh', confirmPassword: 'abcdefgh' };
  assert.deepEqual(validateRecovery(form), {}, 'recovery retains its 8-character policy');
  assert.equal(validateRecovery({ ...form, confirmPassword: 'different' }).confirmPassword, 'Passwords do not match.');
  assert.ok(validateRecovery({ ...form, newPassword: '😀'.repeat(19) }).newPassword);
  assert.deepEqual(validateRecovery({ newPassword: 'abcdefgh', confirmPassword: 'abcdefgh' }, 'reset'), {});
  assert.ok(validateRecovery({ registrationNumber: 'admin', recoveryKey: 'short' }, 'admin').recoveryKey);
});

test('field mapping trusts status and field keys, translates diagnostics, and never guesses ambiguous conflicts', () => {
  const diagnostic = 'MongoServerError: secret connection string /srv/internal.js:123';
  for (const status of [500, 502, 503, 429, 401, 403, undefined]) assert.deepEqual(serverFieldErrors({ status, fieldErrors: { email: diagnostic } }), {});
  assert.deepEqual(serverFieldErrors({ status: 400, fieldErrors: { email: diagnostic, unknown: diagnostic } }), {});
  assert.deepEqual(serverFieldErrors({ status: 400, fieldErrors: { email: 'Invalid email address' } }), { email: fieldMessages.email });
  assert.deepEqual(serverFieldErrors({ status: 409, fieldErrors: { email: 'This value is unavailable. Choose another value.' } }), { email: 'This email address is already in use.' });
  assert.deepEqual(registrationServerErrors({ status: 409, message: 'Registration number or email is already in use.' }), {});
  assert.deepEqual(registrationServerErrors({ status: 409, message: 'This email address is already in use.' }), { email: 'This email address is already in use.' });
  assert.deepEqual(registrationServerErrors({ status: 400, message: 'Registration number does not match the configured university format.' }), { reg: 'Registration number does not match the configured university format.' });
  assert.equal(formErrorMessage(new Error(diagnostic)), SERVER_ERROR);
});

test('API failures keep technical payloads out of messages and fields, while retaining request metadata and rate limits', async t => {
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  for (const status of [400, 500, 502, 503]) {
    globalThis.fetch = async () => Response.json({ message: 'TypeError: database password secret', requestId: 'internal-reference', fieldErrors: { email: 'Stack trace /srv/file.js:123' } }, { status });
    await assert.rejects(apiRequest('/auth/register/student'), error => {
      assert.equal(error.message, SERVER_ERROR); assert.equal(error.requestId, 'internal-reference');
      assert.deepEqual(error.fieldErrors, {});
      return true;
    });
  }
  globalThis.fetch = async () => { throw new TypeError('Sensitive network diagnostic'); };
  await assert.rejects(apiRequest('/auth/login'), error => error.message === NETWORK_ERROR && error.code === 'NETWORK_ERROR');
  globalThis.fetch = async () => new Response('<html>proxy stack trace</html>', { status: 502 });
  await assert.rejects(apiRequest('/profile'), error => error.message === SERVER_ERROR);
  globalThis.fetch = async () => Response.json({ message: 'stack trace' }, { status: 429, headers: { 'Retry-After': '120' } });
  await assert.rejects(apiRequest('/auth/login'), error => error.retryAfterSeconds === 120 && /Too many attempts/.test(error.message));
});
