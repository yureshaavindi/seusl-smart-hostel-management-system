import test from 'node:test';
import assert from 'node:assert/strict';
import { domEnvironment } from './helpers/domEnvironment.js';

for (const initialType of ['student', 'warden']) {
  test(`registration heading and messages follow form switches starting from ${initialType}`, async t => {
    const requests = [];
    const env = await domEnvironment(t, async url => {
      requests.push(url);
      return Response.json({ rooms: [] });
    });
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
      else delete globalThis.localStorage;
    });
    window.history.replaceState({}, '', `/register/${initialType}`);
    await env.mount('/src/App.jsx');
    const opposite = initialType === 'student' ? 'warden' : 'student';
    for (const type of [initialType, opposite, initialType]) {
      const warden = type === 'warden';
      assert.equal(document.querySelector('main h1').textContent, warden ? 'Sub-Warden Registration' : 'Student Registration');
      assert.equal(document.querySelector('label[for="registration-reg"]').textContent, warden ? 'Sub-Warden registration number' : 'University registration number');
      await env.interact(() => env.user.click(document.querySelector('button[type="submit"]')));
      assert.equal(document.getElementById('registration-reg-error').textContent, warden ? 'Please enter a valid Sub-Warden registration number.' : 'Please enter a valid university registration number.');
      assert.equal(document.getElementById('registration-villa-error').textContent, warden ? 'Please select your assigned villa.' : 'Please select your preferred villa.');
      assert.equal(document.activeElement.name, 'name', 'focus still moves to the first invalid field');
      await env.interact(() => env.user.type(document.querySelector('[name="reg"]'), 'invalid'));
      assert.equal(document.getElementById('registration-reg-error').textContent, warden ? 'Please enter a valid Sub-Warden registration number.' : 'Please enter a valid university registration number.');
      await env.interact(() => env.user.click(document.querySelector('.section-intro button')));
    }
    assert.ok(requests.every(url => url === '/api/public/rooms'), 'invalid registrations never reach the submission API');
  });
}
