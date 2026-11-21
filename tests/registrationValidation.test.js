import test from 'node:test';
import assert from 'node:assert/strict';
import { focusRegistrationError, registrationPayload, registrationServerErrors, validateRegistration } from '../src/registrationValidation.js';

const student = { name: 'Test Student', reg: 'SEU/IS/21/ICT/001', gender: 'Female', villa: 'Villa 1', floor: '1',
  room: 'V1-F1-R001', phone: '+94770000000', address: 'Test address', email: 'student@gmail.com',
  password: 'ValidPassword1', confirmPassword: 'ValidPassword1', rulesAccepted: true };
const rooms = [{ roomId: student.room, hostelType: 'female', villa: 'Villa 1', floor: 1, availableBeds: 2 }];
const warden = { ...student, reg: 'SW/F/V1/01', email: 'warden@example.com' };

test('both registrations report all missing fields and retain distinct requirements', () => {
  assert.deepEqual(Object.keys(validateRegistration({})).sort(), ['name','reg','gender','villa','room','phone','address','email','password','confirmPassword','rulesAccepted'].sort());
  assert.deepEqual(Object.keys(validateRegistration({}, { warden: true })).sort(), ['name','reg','gender','villa','phone','address','email','password','confirmPassword'].sort());
  assert.deepEqual(validateRegistration(student, { rooms }), {});
  assert.deepEqual(validateRegistration(warden, { warden: true }), {});
  assert.ok(validateRegistration({ ...student, rulesAccepted: false }, { rooms }).rulesAccepted);
  assert.deepEqual(validateRegistration({ ...warden, rulesAccepted: false, room: '' }, { warden: true }), {});
});

test('field lengths, formats, selections and role-specific identifiers match existing rules', () => {
  for (const [key, values] of Object.entries({ name: [' ', 'a', 'a'.repeat(121)], reg: ['invalid', 'A'.repeat(80) + '/B/C/D'], gender: ['Other'],
    villa: ['Villa 6'], floor: ['5'], room: ['wrong-room'], phone: ['123', 'letters-only'], address: ['aa', 'a'.repeat(501)],
    email: ['bad-email', 'student@example.com', 'student..name@gmail.com'],
    password: ['short1Aa', 'ALLUPPERCASE123', 'alllowercase123', 'NoDigitsHere'], confirmPassword: ['different'] })) {
    for (const value of values) assert.ok(validateRegistration({ ...student, [key]: value }, { rooms })[key], key);
  }
  for (const patch of [{ reg: 'SW/X/V1/01' }, { reg: 'SW/M/V1/01' }, { villa: 'Villa 2' }]) {
    assert.ok(validateRegistration({ ...warden, ...patch }, { warden: true }).reg);
  }
  assert.deepEqual(validateRegistration({ ...warden, name: ' A B ', reg: 'sw/f/v1/01', phone: ' +94770000000 ', address: ' abc ', email: 'WARDEN@EXAMPLE.COM' }, { warden: true }), {});
});

test('conditional room controls and live availability are checked without changing allocation behavior', () => {
  const villa5 = { ...student, villa: 'Villa 5', building: 'H1', floor: '', room: 'H1-R001' };
  const villa5Rooms = [{ roomId: villa5.room, hostelType: 'female', villa: 'Villa 5', floor: 0, building: 'H1', availableBeds: 1 }];
  assert.deepEqual(validateRegistration(villa5, { rooms: villa5Rooms }), {});
  assert.ok(validateRegistration({ ...villa5, building: '' }, { rooms: villa5Rooms }).building);
  for (const patch of [{ availableBeds: 0 }, { hostelType: 'male' }, { villa: 'Villa 2' }, { floor: 2 }]) {
    assert.ok(validateRegistration(student, { rooms: [{ ...rooms[0], ...patch }] }).room);
  }
  assert.ok(validateRegistration(student, { rooms: [] }).room);
});

test('password limits use UTF-8 bytes, preserve raw passwords, and validate confirmation separately', () => {
  for (const prefix of ['a'.repeat(68), '😀'.repeat(17), 'é'.repeat(34)]) {
    const password = 'Aa1' + prefix + 'x';
    assert.equal(new TextEncoder().encode(password).length, 72);
    assert.deepEqual(validateRegistration({ ...student, password, confirmPassword: password }, { rooms }), {});
    assert.match(validateRegistration({ ...student, password: password + 'x', confirmPassword: password + 'x' }, { rooms }).password, /UTF-8 bytes/);
  }
  const raw = ' ValidPassword1 ';
  assert.equal(registrationPayload({ ...student, password: raw, confirmPassword: raw }, false).password, raw);
  const payload = registrationPayload({ ...student, reg: ' seu/is/21/ict/001 ', email: ' STUDENT@GMAIL.COM ' }, false);
  assert.equal(payload.registrationNumber, student.reg);
  assert.equal(payload.email, student.email);
  assert.equal(payload.hostelType, 'female');
  assert.equal(payload.preferredRoom, student.room);
  assert.equal(registrationPayload(warden, true).assignedVilla, 'Villa 1');
  assert.equal(registrationPayload(warden, true).rulesAccepted, undefined);
});

test('server errors map only identifiable fields and keep general failures at form level', () => {
  assert.deepEqual(registrationServerErrors({ status: 400, fieldErrors: { fullName: ['Too small: expected string to have >=2 characters'], email: ['Invalid email'] } }), { name: 'Please enter your full name.', email: 'Please enter a valid email address.' });
  assert.deepEqual(registrationServerErrors({ status: 400, issues: [{ path: ['preferredRoom'], message: 'Invalid input' }] }), { room: 'Please select an available room.' });
  assert.deepEqual(registrationServerErrors({ status: 409, code: 'ROOM_UNAVAILABLE', message: 'Room full' }), { room: 'Please select an available room.' });
  assert.deepEqual(registrationServerErrors({ status: 409, message: 'Registration number or email is already in use.' }), {});
  assert.deepEqual(registrationServerErrors({ status: 409, message: 'This registration number is already registered.', fieldErrors: { registrationNumber: 'This registration number is already registered.' } }), { reg: 'This registration number is already registered.' });
  for (const error of [{ message: 'The server could not be reached.' }, { status: 500, message: 'Selected room service failed' }, { status: 429, message: 'Too many registration attempts.' }, { message: 'Too small: expected string to have >=2 characters' }]) {
    assert.deepEqual(registrationServerErrors(error), {});
  }
});

test('first invalid control is scrolled and focused, with reduced-motion and general-error fallbacks', () => {
  const calls = [];
  const control = { scrollIntoView: options => calls.push(options), focus: options => calls.push(options) };
  focusRegistrationError({ querySelector: selector => selector.includes('aria-invalid') ? control : null }, true);
  assert.deepEqual(calls, [{ behavior: 'auto', block: 'center' }, { preventScroll: true }]);
  calls.length = 0;
  focusRegistrationError({ querySelector: selector => selector.includes('data-form-error') ? control : null });
  assert.deepEqual(calls, [{ behavior: 'smooth', block: 'center' }, { preventScroll: true }]);
  assert.doesNotThrow(() => focusRegistrationError(null));
});

test('registration messages distinguish Sub-Wardens while preserving Student wording and validation rules', () => {
  for (const reg of ['', ' ', 'invalid', 'SW/X/V1/01']) {
    assert.equal(validateRegistration({ ...warden, reg }, { warden: true }).reg, 'Please enter a valid Sub-Warden registration number.');
  }
  for (const reg of ['', ' ', 'invalid']) {
    assert.equal(validateRegistration({ ...student, reg }, { rooms }).reg, 'Please enter a valid university registration number.');
  }
  for (const villa of ['', 'Villa 6']) {
    assert.equal(validateRegistration({ ...warden, villa }, { warden: true }).villa, 'Please select your assigned villa.');
    assert.equal(validateRegistration({ ...student, villa }, { rooms }).villa, 'Please select your preferred villa.');
  }
  assert.equal(validateRegistration({ ...warden, reg: 'A'.repeat(81) }, { warden: true }).reg, 'Registration number must be at most 80 characters.');
  for (const patch of [{ reg: 'SW/M/V1/01' }, { villa: 'Villa 2' }]) {
    assert.equal(validateRegistration({ ...warden, ...patch }, { warden: true }).reg, 'Registration number must match your gender, hostel section, and assigned villa.');
  }
});

test('server validation messages follow the active registration type without replacing specific conflicts', () => {
  for (const error of [
    { status: 400, fieldErrors: { registrationNumber: ['Invalid input'], assignedVilla: ['Required'] } },
    { status: 400, fieldErrors: { reg: 'Please enter a valid university registration number.', villa: 'Please select your preferred villa.' } },
    { status: 400, issues: [{ path: ['registrationNumber'], message: 'Invalid input' }, { path: ['assignedVilla'], message: 'Invalid option' }] }
  ]) {
    assert.deepEqual(registrationServerErrors(error, { warden: true }), { reg: 'Please enter a valid Sub-Warden registration number.', villa: 'Please select your assigned villa.' });
    assert.deepEqual(registrationServerErrors(error), { reg: 'Please enter a valid university registration number.', villa: 'Please select your preferred villa.' });
  }
  assert.deepEqual(registrationServerErrors({ status: 409, fieldErrors: { registrationNumber: 'This registration number is already in use.' } }, { warden: true }), { reg: 'This registration number is already in use.' });
});
