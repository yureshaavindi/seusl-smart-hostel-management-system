import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { domEnvironment } from './helpers/domEnvironment.js';

function errorFor(control) {
  assert.equal(control.getAttribute('aria-invalid'), 'true');
  const error = document.getElementById(control.getAttribute('aria-describedby'));
  assert.ok(error, 'description exists when the invalid field receives focus');
  assert.ok(error.querySelector('svg[aria-hidden="true"]'));
  return error;
}

test('login keyboard submission places required errors below controls and clears only corrected errors', async t => {
  let calls = 0;
  const env = await domEnvironment(t, async () => { calls++; return Response.json({}); });
  await env.mount('/src/PublicSite.jsx', 'default', { path: '/login' });
  const identifier = document.querySelector('input[name="registrationNumber"]'), password = document.querySelector('input[name="password"]');
  identifier.focus();
  await env.interact(() => env.user.keyboard('{Enter}'));
  assert.equal(calls, 0); assert.equal(document.activeElement, identifier);
  const message = errorFor(identifier);
  assert.ok(identifier.nextElementSibling.contains(message));
  assert.ok(password.closest('.password-input-wrap').nextElementSibling.contains(errorFor(password)));
  assert.equal(env.scrolls.at(-1).options.behavior, 'auto', 'reduced-motion setting is honored');
  await env.interact(() => env.user.type(identifier, 'registered-id'));
  assert.equal(identifier.hasAttribute('aria-invalid'), false);
  assert.equal(password.getAttribute('aria-invalid'), 'true');
  await env.interact(() => env.user.tab());
  assert.equal(document.activeElement, password);
  await env.interact(() => env.user.type(password, 'legacy'));
  assert.equal(document.querySelectorAll('.field-error').length, 0);
});

test('recovery mismatch belongs only to confirmation and clears when either password is corrected', async t => {
  let calls = 0;
  const env = await domEnvironment(t, async () => { calls++; return Response.json({ message: 'Request submitted.' }); });
  await env.mount('/src/PasswordRecovery.jsx', 'ForgotPasswordPage');
  const id = document.querySelector('[name="registrationNumber"]'), password = document.querySelector('[name="newPassword"]'), confirmation = document.querySelector('[name="confirmPassword"]');
  for (const [control, value] of [[id, 'registered-id'], [password, 'abcdefgh'], [confirmation, 'different']]) await env.interact(() => env.user.type(control, value));
  await env.interact(() => env.user.click(document.querySelector('button[type="submit"]')));
  assert.equal(calls, 0); assert.equal(document.activeElement, confirmation);
  assert.match(errorFor(confirmation).textContent, /Passwords do not match/);
  assert.equal(password.hasAttribute('aria-invalid'), false);
  await env.interact(() => env.user.clear(password));
  await env.interact(() => env.user.type(password, 'different'));
  assert.equal(document.querySelectorAll('.field-error').length, 0);
  await env.interact(() => env.user.click(document.querySelector('button[type="submit"]')));
  assert.equal(calls, 1);
});

for (const failure of ['server', 'network', 'credentials', 'unrelated']) test(`login ${failure} errors remain general and never mark credentials invalid`, async t => {
  const env = await domEnvironment(t, async () => {
    if (failure === 'network') throw new TypeError('internal diagnostic');
    return Response.json({ message: failure === 'credentials' ? 'Registration number or password is incorrect.' : 'MongoDB stack trace with private reference', fieldErrors: failure === 'unrelated' ? { email: 'Invalid email address' } : { password: 'server failed' } }, { status: failure === 'credentials' ? 401 : failure === 'unrelated' ? 400 : 500 });
  });
  await env.mount('/src/PublicSite.jsx', 'default', { path: '/login' });
  await env.interact(() => env.user.type(document.querySelector('[name="registrationNumber"]'), 'registered-id'));
  await env.interact(() => env.user.type(document.querySelector('[name="password"]'), 'legacy'));
  await env.interact(() => env.user.click(document.querySelector('button[type="submit"]')));
  assert.equal(document.querySelectorAll('[aria-invalid="true"]').length, 0);
  const message = document.querySelector('[role="alert"]').textContent;
  assert.equal(message, failure === 'network' ? 'Unable to connect. Please check your internet connection and try again.' : failure === 'credentials' ? 'Registration number or password is incorrect.' : 'Something went wrong. Please try again.');
  assert.doesNotMatch(document.body.textContent, /MongoDB|stack trace|private reference|internal diagnostic/);
});

test('legacy forms retain native format and numeric constraints with field-level errors', async t => {
  const env = await domEnvironment(t);
  const { default: Form } = await env.vite.ssrLoadModule('/src/ValidatedForm.jsx');
  let calls = 0;
  await env.render(React.createElement(Form, { onSubmit: () => calls++ },
    React.createElement('label', null, 'Email', React.createElement('input', { name: 'email', type: 'email', required: true })),
    React.createElement('label', null, 'Amount', React.createElement('input', { name: 'amount', type: 'number', min: 1, max: 500, step: 1, required: true })),
    React.createElement('button', { type: 'submit' }, 'Save')));
  const email = document.querySelector('[name="email"]'), amount = document.querySelector('[name="amount"]');
  await env.interact(() => env.user.type(email, 'invalid'));
  await env.interact(() => env.user.type(amount, '501'));
  await env.interact(() => env.user.click(document.querySelector('button')));
  assert.equal(calls, 0); assert.match(errorFor(email).textContent, /valid email/); errorFor(amount);
  await env.interact(() => env.user.clear(email)); await env.interact(() => env.user.type(email, 'name@example.com'));
  await env.interact(() => env.user.clear(amount)); await env.interact(() => env.user.type(amount, '500'));
  await env.interact(() => env.user.click(document.querySelector('button')));
  assert.equal(calls, 1);
});

for (const warden of [false, true]) test(`${warden ? 'Sub-Warden' : 'Student'} registration separates field conflicts, ambiguous duplicates, server failures and network failures`, async t => {
  let failure = 'field';
  const env = await domEnvironment(t, async url => {
    if (url === '/api/public/rooms') return Response.json({ rooms: [{ roomId: 'V1-F1-R001', villa: 'Villa 1', hostelType: 'female', floor: 1, availableBeds: 2 }] });
    if (failure === 'network') throw new TypeError('secret diagnostic');
    if (failure === 'field') return Response.json({ fieldErrors: { email: 'This value is unavailable. Choose another value.' } }, { status: 409 });
    if (failure === 'ambiguous') return Response.json({ message: 'Registration number or email is already in use.' }, { status: 409 });
    return Response.json({ message: 'Internal error: secret diagnostic', requestId: 'private-ref', fieldErrors: { email: 'Invalid' } }, { status: 503 });
  });
  await env.mount('/src/RegistrationForm.jsx', 'default', { warden, onSwitch() {}, onSubmitted() { assert.fail('failures must not submit'); } });
  const get = name => document.querySelector(`[name="${name}"]`);
  for (const [name, value] of Object.entries({ name: 'Test Name', reg: warden ? 'SW/F/V1/01' : 'SEU/IS/21/ICT/001', phone: '+94770000000', address: 'Test address', email: warden ? 'name@example.com' : 'name@gmail.com', password: 'ValidPassword1', confirmPassword: 'ValidPassword1' })) await env.interact(() => env.user.type(get(name), value));
  await env.interact(() => env.user.selectOptions(get('gender'), 'Female'));
  await env.interact(() => env.user.selectOptions(get('villa'), 'Villa 1'));
  if (!warden) {
    await env.interact(() => env.user.selectOptions(get('floor'), '1'));
    await env.interact(() => env.user.selectOptions(get('room'), 'V1-F1-R001'));
    await env.interact(() => env.user.click(get('rulesAccepted')));
  }
  const submit = () => env.interact(() => env.user.click(document.querySelector('button[type="submit"]')));
  await submit();
  assert.match(errorFor(get('email')).textContent, /already in use/);
  assert.equal(document.querySelector('[data-form-error]'), null, 'no duplicate general alert');
  assert.equal(document.activeElement, get('email'));
  await env.interact(() => env.user.type(get('address'), ' updated'));
  assert.equal(get('email').getAttribute('aria-invalid'), 'true', 'unrelated edits retain the server field error');
  await env.interact(() => env.user.clear(get('email')));
  await env.interact(() => env.user.type(get('email'), warden ? 'another@example.com' : 'another@gmail.com'));
  assert.equal(get('email').hasAttribute('aria-invalid'), false);
  for (const mode of ['ambiguous','server','network']) {
    failure = mode; await submit();
    assert.equal(document.querySelectorAll('[aria-invalid="true"]').length, 0);
    assert.equal(document.querySelector('[data-form-error]').textContent, mode === 'ambiguous' ? 'Registration number or email is already in use.' : mode === 'server' ? 'Something went wrong. Please try again.' : 'Unable to connect. Please check your internet connection and try again.');
    assert.doesNotMatch(document.body.textContent, /secret diagnostic|private-ref/);
  }
});

test('profile server field failures appear once beneath their field and server failures stay general', async t => {
  let failure = 'field';
  const profile = { id: 'test', role: 'admin', fullName: 'Test User', email: 'name@example.com', phone: '+94770000000', address: 'Test address', registrationNumber: 'ADMIN/01' };
  const env = await domEnvironment(t, async (_url, options) => options.method === 'PATCH'
    ? Response.json({ message: 'Technical debug details', fieldErrors: { email: 'This value is unavailable. Choose another value.' } }, { status: failure === 'field' ? 409 : 500 })
    : Response.json({ profile }));
  await env.mount('/src/MyProfile.jsx', 'default', { user: profile, onUpdate() {} });
  await env.interact(() => env.user.click(Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Edit Profile')));
  const submit = () => env.interact(() => env.user.click(Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Save Changes')));
  await submit();
  const email = document.getElementById('profile-email');
  assert.match(errorFor(email).textContent, /already in use/);
  assert.equal(document.querySelectorAll('[role="alert"]').length, 0);
  failure = 'server'; await submit();
  assert.equal(email.hasAttribute('aria-invalid'), false);
  assert.equal(document.querySelector('[role="alert"]').textContent, 'Something went wrong. Please try again.');
});

test('a server field conflict on a shared form survives unrelated edits', async t => {
  const env = await domEnvironment(t);
  const { default: Form } = await env.vite.ssrLoadModule('/src/ValidatedForm.jsx');
  await env.render(React.createElement(Form, { serverErrors: { email: 'This email address is already in use.' } },
    React.createElement('label', null, 'Email', React.createElement('input', { name: 'email', type: 'email', defaultValue: 'name@example.com' })),
    React.createElement('label', null, 'Notes', React.createElement('input', { name: 'notes' }))));
  const email = document.querySelector('[name="email"]');
  errorFor(email);
  await env.interact(() => env.user.type(document.querySelector('[name="notes"]'), 'Unrelated update'));
  errorFor(email);
  await env.interact(() => env.user.type(email, '.lk'));
  assert.equal(email.hasAttribute('aria-invalid'), false);
});

test('room availability network errors do not create a misleading room validation error', async t => {
  const env = await domEnvironment(t, async () => { throw new TypeError('internal network details'); });
  await env.mount('/src/RegistrationForm.jsx', 'default', { onSwitch() {}, onSubmitted() {} });
  await env.interact(() => env.user.click(document.querySelector('button[type="submit"]')));
  assert.equal(document.querySelector('[name="room"]').hasAttribute('aria-invalid'), false);
  assert.equal(document.querySelectorAll('[role="alert"]').length, 1);
  assert.equal(document.querySelector('[role="alert"]').textContent, 'Unable to connect. Please check your internet connection and try again.');
  assert.doesNotMatch(document.body.textContent, /No available rooms/);
});

test('registration number change requests put a known conflict beside the identifier without a duplicate alert', async t => {
  const env = await domEnvironment(t, async () => Response.json({ fieldErrors: { registrationNumber: 'This registration number is unavailable.' } }, { status: 409 }));
  await env.mount('/src/MyProfile.jsx', 'RegistrationNumberPanel', { user: { role: 'admin', registrationNumber: 'ADMIN/OLD' }, onChanged() {} });
  const number = document.getElementById('identifier-new');
  await env.interact(() => env.user.type(number, 'ADMIN/NEW'));
  await env.interact(() => env.user.type(document.getElementById('identifier-password'), 'CurrentPassword1'));
  await env.interact(() => env.user.click(document.querySelector('button[type="submit"]')));
  assert.match(errorFor(number).textContent, /unavailable/);
  assert.equal(document.activeElement, number);
  assert.equal(document.querySelectorAll('[role="alert"]').length, 0);
});
