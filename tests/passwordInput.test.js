import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('password visibility controls start hidden and have independent accessible targets', async () => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error' });
  try {
    const { default: PasswordInput } = await vite.ssrLoadModule('/src/PasswordInput.jsx');
    const markup = renderToStaticMarkup(React.createElement(React.Fragment, null,
      React.createElement(PasswordInput, { 'aria-label': 'New password', value: 'sample', readOnly: true }),
      React.createElement(PasswordInput, { 'aria-label': 'Confirm password', value: 'sample', readOnly: true })
    ));
    const inputs = [...markup.matchAll(/<input\b[^>]*>/g)].map(([input]) => input);
    const buttons = [...markup.matchAll(/<button\b[^>]*>/g)].map(([button]) => button);
    assert.equal(inputs.length, 2);
    assert.equal(buttons.length, 2);
    assert.ok(inputs.every(input => input.includes('type="password"')));
    assert.ok(inputs.some(input => input.includes('aria-label="New password"')));
    assert.ok(inputs.some(input => input.includes('aria-label="Confirm password"')));
    const inputIds = inputs.map(input => input.match(/\bid="([^"]+)"/)?.[1]);
    const controls = buttons.map(button => button.match(/aria-controls="([^"]+)"/)?.[1]);
    assert.equal(new Set(inputIds).size, 2);
    assert.deepEqual(controls, inputIds);
    assert.ok(buttons.every(button => button.includes('aria-label="Show password"') && button.includes('aria-pressed="false"')));
  } finally {
    await vite.close();
  }
});
