import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

for (const warden of [false, true]) {
  test(`${warden ? 'Sub-Warden' : 'Student'} registration displays all errors, clears corrections, and preserves submissions`, async () => {
    const originalFetch = globalThis.fetch, originalWindow = globalThis.window;
    const slots = [];
    let cursor = 0, effects = [], mode = 'success', submitted = 0, release;
    const posts = [];
    globalThis.__registrationHooks = {
      useState(initial) {
        const index = cursor++;
        if (!(index in slots)) slots[index] = initial;
        return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
      },
      useRef(initial) { const index = cursor++; return slots[index] ||= { current: initial }; },
      useEffect(effect, dependencies) {
        const index = cursor++;
        if (!slots[index] || dependencies.some((value, i) => value !== slots[index][i])) effects.push(effect);
        slots[index] = dependencies;
      }
    };
    globalThis.window = { matchMedia: () => ({ matches: true }) };
    globalThis.fetch = async (url, options) => {
      if (url === '/api/public/rooms') return Response.json({ rooms: [{ roomId: 'V1-F1-R001', hostelType: 'female', villa: 'Villa 1', floor: 1, availableBeds: 2, roomType: 'Quad', capacity: 4, annualRoomFee: 2000 }] });
      posts.push({ url, options });
      if (mode === 'field') return Response.json({ message: 'Invalid email', fieldErrors: { email: ['This value is unavailable. Choose another value.'] } }, { status: 400 });
      if (mode === 'network') throw new TypeError('Synthetic network failure');
      if (mode === 'pending') return new Promise(resolve => { release = resolve; });
      return Response.json({ success: true, registrationId: 'synthetic-registration' }, { status: 201 });
    };
    const vite = await createServer({
      optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error',
      plugins: [{ name: 'registration-test-hooks', enforce: 'pre', transform(source, id) {
        if (id.endsWith('/src/RegistrationForm.jsx')) return source.replace("import React, { useEffect, useRef, useState } from 'react';", "import React from 'react'; const { useEffect, useRef, useState } = globalThis.__registrationHooks;");
      } }]
    });
    function nodes(element) {
      if (!element || typeof element !== 'object') return [];
      if (element.type?.name === 'RegistrationField') return nodes(element.type(element.props));
      return [element, ...[element.props?.children].flat(Infinity).flatMap(nodes)];
    }
    const settle = () => new Promise(resolve => setImmediate(resolve));
    try {
      const { default: Component } = await vite.ssrLoadModule('/src/RegistrationForm.jsx');
      let tree;
      const render = () => { cursor = 0; tree = Component({ warden, onSwitch() {}, onSubmitted: () => submitted++ }); return tree; };
      const flush = () => { const pending = effects; effects = []; pending.forEach(effect => effect()); };
      const change = (name, value) => {
        const control = nodes(render()).find(node => node.props?.name === name);
        assert.ok(control, name);
        control.props.onChange({ target: { value, checked: value } });
      };
      const submit = async () => { await nodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); render(); flush(); };
      render(); flush(); await settle(); render();
      await submit();
      assert.equal(posts.length, 0, 'invalid form never reaches registration API');
      let markup = renderToStaticMarkup(tree);
      for (const name of ['name', 'reg', 'gender', 'villa', 'phone', 'address', 'email', 'password', 'confirmPassword', ...(!warden ? ['room', 'rulesAccepted'] : [])]) {
        assert.ok(markup.includes(`id="registration-${name}-error"`), name);
        assert.ok(markup.includes(`aria-describedby="registration-${name}-error"`), name);
      }
      assert.match(markup, /aria-invalid="true"/);
      assert.match(markup, /aria-live="polite"/);
      change('name', 'Test Registrant');
      markup = renderToStaticMarkup(render());
      assert.doesNotMatch(markup, /id="registration-name-error"/);
      assert.match(markup, /id="registration-phone-error"/, 'editing one field retains other errors');
      const values = { reg: warden ? 'SW/F/V1/01' : 'SEU/IS/21/ICT/001', gender: 'Female', villa: 'Villa 1',
        ...(!warden ? { floor: '1', room: 'V1-F1-R001' } : {}), phone: '+94770000000', address: 'Test address',
        email: warden ? 'warden@example.com' : 'student@gmail.com', password: 'ValidPassword1', confirmPassword: 'ValidPassword1', ...(!warden ? { rulesAccepted: true } : {}) };
      for (const [name, value] of Object.entries(values)) change(name, value);
      mode = 'field'; await submit();
      assert.equal(posts.length, 1);
      assert.match(renderToStaticMarkup(tree), /This email address is already in use/);
      change('email', warden ? 'another@example.com' : 'another@gmail.com');
      assert.doesNotMatch(renderToStaticMarkup(render()), /This email address is already in use/);
      mode = 'network'; await submit();
      assert.match(renderToStaticMarkup(tree), /data-form-error/);
      assert.match(renderToStaticMarkup(tree), /Unable to connect/);
      mode = 'pending';
      const pending = submit();
      await settle();
      const count = posts.length;
      await submit();
      assert.equal(posts.length, count, 'a repeated submit cannot duplicate an in-flight registration');
      assert.match(renderToStaticMarkup(render()), /aria-busy="true"/);
      release(Response.json({ success: true, registrationId: 'synthetic-registration' }, { status: 201 }));
      await pending;
      assert.equal(submitted, 1);
      const last = posts.at(-1);
      assert.equal(last.url, `/api/auth/register/${warden ? 'warden' : 'student'}`);
      assert.equal(last.options.credentials, 'include');
      const payload = JSON.parse(last.options.body);
      assert.equal(payload.fullName, 'Test Registrant');
      assert.equal(payload.hostelType, 'female');
      assert.equal(payload.password, values.password);
      assert.equal(warden ? payload.assignedVilla : payload.preferredRoom, warden ? 'Villa 1' : 'V1-F1-R001');
      if (!warden) assert.equal(payload.rulesAccepted, true);
    } finally {
      await vite.close();
      globalThis.fetch = originalFetch;
      globalThis.window = originalWindow;
      delete globalThis.__registrationHooks;
    }
  });
}
