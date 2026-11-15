import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import userEvent from '@testing-library/user-event';
import { createServer } from 'vite';

async function setup() {
  const dom = new JSDOM('<!doctype html><html><head><meta name="theme-color"></head><body><div id="root"></div><button id="outside">Outside</button><div id="blank">Outside text</div></body></html>', {
    url: 'http://localhost/', runScripts: 'outside-only'
  });
  // jsdom 27 lacks CSS.escape; user-event needs it for React's generated
  // radio-group names (for example theme-:r0:). Browsers provide this API.
  dom.window.CSS = { escape: value => String(value).replace(/[^a-zA-Z0-9_-]/g, character => `\\${character}`) };
  const mediaListeners = new Set();
  const media = { matches: false, addEventListener: (_event, fn) => mediaListeners.add(fn), removeEventListener: (_event, fn) => mediaListeners.delete(fn) };
  dom.window.matchMedia = () => media;
  const bootstrap = fs.readFileSync(new URL('../public/theme-init.js', import.meta.url), 'utf8');
  dom.window.eval(bootstrap);
  const previous = new Map();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = await import('react-dom/client');
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error' });
  const { ThemeProvider } = await vite.ssrLoadModule('/src/ThemeProvider.jsx');
  const { default: Control } = await vite.ssrLoadModule('/src/ThemeControl.jsx');
  const root = createRoot(document.getElementById('root'));
  await act(async () => { root.render(React.createElement(ThemeProvider, null, React.createElement(Control))); });
  const user = userEvent.setup({ document: dom.window.document });
  return {
    dom, user, bootstrap, media, mediaListeners,
    details: document.querySelector('details'), summary: document.querySelector('summary'),
    radio: value => document.querySelector(`input[value="${value}"]`),
    interact: action => act(action),
    async cleanup() {
      await act(async () => root.unmount());
      dom.window.__SEUSL_THEME__.destroy();
      await vite.close(); dom.window.close();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
      }
    }
  };
}

test('label text and radio clicks keep the menu open, update selection, and persist every theme', async () => {
  const env = await setup();
  try {
    await env.interact(() => env.user.click(env.summary));
    assert.equal(env.details.open, true);
    for (const value of ['dark', 'light', 'system']) {
      // Start on the focused summary: a press on non-focusable label text must
      // not dismiss the menu during blur, before its forwarded radio click.
      env.summary.focus();
      const labelText = env.radio(value).nextElementSibling;
      await env.interact(() => env.user.pointer({ target: labelText, keys: '[MouseLeft>]' }));
      assert.equal(env.details.open, true, 'label press must not dismiss the menu before click');
      await env.interact(() => env.user.pointer({ keys: '[/MouseLeft]' }));
      assert.equal(env.radio(value).checked, true);
      assert.equal(env.dom.window.localStorage.getItem('seusl-hostel-theme'), value);
      assert.equal(document.documentElement.dataset.themePreference, value);
      assert.equal(document.documentElement.dataset.theme, value === 'dark' ? 'dark' : 'light');
      assert.equal(env.details.open, true);
    }
    await env.interact(() => env.user.click(env.radio('dark')));
    assert.equal(env.radio('dark').checked, true);
    await env.interact(() => env.user.pointer({ target: env.radio('light').nextElementSibling, keys: '[TouchA]' }));
    assert.equal(env.radio('light').checked, true, 'touching the label selects its radio');
    assert.equal(env.details.open, true);
    await env.interact(() => env.user.click(env.radio('dark')));
    const refreshed = new JSDOM('<!doctype html><html></html>', { url: 'http://localhost/', runScripts: 'outside-only' });
    try {
      refreshed.window.localStorage.setItem('seusl-hostel-theme', env.dom.window.localStorage.getItem('seusl-hostel-theme'));
      refreshed.window.matchMedia = () => ({ matches: false, addEventListener() {} });
      refreshed.window.eval(env.bootstrap);
      assert.equal(refreshed.window.document.documentElement.dataset.theme, 'dark');
    } finally { refreshed.window.close(); }
  } finally { await env.cleanup(); }
});

test('keyboard radio selection, Escape, focus departure and outside pointer dismissal work', async () => {
  const env = await setup();
  try {
    await env.interact(() => env.user.tab());
    assert.equal(document.activeElement, env.summary);
    // jsdom does not implement summary's native Enter/Space activation.
    await env.interact(() => env.user.click(env.summary));
    assert.equal(env.details.open, true);
    await env.interact(() => env.user.tab());
    assert.equal(document.activeElement, env.radio('system'));
    await env.interact(() => env.user.keyboard('{ArrowRight}'));
    assert.equal(env.radio('light').checked, true);
    assert.equal(env.details.open, true);
    await env.interact(() => env.user.keyboard('{ArrowRight}'));
    assert.equal(env.radio('dark').checked, true);
    await env.interact(() => env.user.keyboard('{ArrowRight}'));
    assert.equal(env.radio('system').checked, true);
    assert.equal(env.dom.window.localStorage.getItem('seusl-hostel-theme'), 'system');
    await env.interact(async () => { env.media.matches = true; env.mediaListeners.forEach(fn => fn({ matches: true })); });
    assert.equal(document.documentElement.dataset.theme, 'dark');
    await env.interact(async () => { env.media.matches = false; env.mediaListeners.forEach(fn => fn({ matches: false })); });
    assert.equal(document.documentElement.dataset.theme, 'light');
    await env.interact(() => env.user.keyboard('{Escape}'));
    assert.equal(env.details.open, false); assert.equal(document.activeElement, env.summary);
    await env.interact(() => env.user.click(env.summary));
    await env.interact(() => env.user.click(document.getElementById('blank')));
    assert.equal(env.details.open, false, 'non-focusable outside content closes the menu');
    await env.interact(() => env.user.click(env.summary));
    await env.interact(() => env.user.click(env.radio('dark')));
    await env.interact(() => env.user.tab());
    assert.equal(env.details.open, false);
    assert.equal(document.activeElement.id, 'outside');
    await env.interact(() => env.user.click(env.summary));
    await env.interact(() => env.user.pointer({ target: document.getElementById('blank'), keys: '[TouchA]' }));
    assert.equal(env.details.open, false, 'touching outside also closes the menu');
  } finally { await env.cleanup(); }
});
