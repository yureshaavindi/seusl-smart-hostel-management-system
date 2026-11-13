import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('Admin review sends displayed version and clears verification after a stale review', async () => {
  const previousWindow = globalThis.window;
  const previousFetch = globalThis.fetch;
  const state = [];
  let cursor = 0;
  let mounted = false;
  let effects = [];
  globalThis.__resetReviewHooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
    useRef(value) { const index = cursor++; return state[index] ||= { current: value }; },
    useEffect(effect) { if (!mounted) effects.push(effect); }
  };
  globalThis.window = { location: { search: '' }, confirm: () => true };
  const request = { _id: 'request-1', role: 'student', requestedAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z', user: { fullName: 'Test Student', registrationNumber: 'SEU/TEST/26/001', role: 'student', status: 'Approved', isActive: true } };
  const submissions = [];
  let listCalls = 0;
  globalThis.fetch = async (url, options) => {
    if (options.method === 'PATCH') {
      submissions.push(JSON.parse(options.body));
      return Response.json({ message: 'Request changed. Refresh and verify again.' }, { status: 409 });
    }
    listCalls++;
    return Response.json({ requests: [{ ...request, updatedAt: listCalls > 1 ? '2026-11-13T00:00:01.000Z' : request.updatedAt }] });
  };
  const vite = await createServer({
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error',
    plugins: [{ name: 'review-test-hooks', enforce: 'pre', transform(source, id) {
      if (!id.endsWith('/src/AdminPasswordResetRequests.jsx')) return;
      return source.replace("import React, { useEffect, useRef, useState } from 'react';", "import React from 'react'; const { useEffect, useRef, useState } = globalThis.__resetReviewHooks;");
    } }]
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  function nodes(element) {
    if (!element || typeof element !== 'object') return [];
    return [element, ...[element.props?.children].flat(Infinity).flatMap(nodes)];
  }
  try {
    const { default: Component } = await vite.ssrLoadModule('/src/AdminPasswordResetRequests.jsx');
    const render = () => { cursor = 0; return Component(); };
    render(); mounted = true;
    for (const effect of effects) effect();
    await settle();
    let tree = render();
    nodes(tree).find(node => node.type === 'textarea').props.onChange({ target: { value: 'Identity verified in person.' } });
    tree = render();
    const approve = nodes(tree).find(node => node.type === 'button' && node.props.children.flat(Infinity).includes('Approve and update password'));
    approve.props.onClick();
    await settle();
    await settle();
    assert.equal(submissions.length, 1);
    assert.deepEqual(submissions[0], { decision: 'Approved', verificationNote: 'Identity verified in person.', expectedUpdatedAt: request.updatedAt });
    assert.equal(listCalls, 2, 'conflict reloads the current request');
    tree = render();
    assert.equal(nodes(tree).find(node => node.type === 'textarea').props.value, '');
    assert.ok(nodes(tree).some(node => node.props?.role === 'alert' && node.props.children.includes('Request changed')));
    const approveButton = view => nodes(view).find(node => node.type === 'button' && node.props.children.flat(Infinity).includes('Approve and update password'));
    approveButton(tree).props.onClick();
    await settle();
    assert.equal(submissions.length, 1, 'a fresh verification note is mandatory after a conflict');
    tree = render();
    nodes(tree).find(node => node.type === 'textarea').props.onChange({ target: { value: 'Verified the updated request in person.' } });
    approveButton(render()).props.onClick();
    await settle();
    await settle();
    assert.equal(submissions.length, 2);
    assert.equal(submissions[1].expectedUpdatedAt, '2026-11-13T00:00:01.000Z');
  } finally {
    await vite.close();
    globalThis.window = previousWindow;
    globalThis.fetch = previousFetch;
    delete globalThis.__resetReviewHooks;
  }
});
