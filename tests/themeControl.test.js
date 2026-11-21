import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { themeEnvironment } from './helpers/themeEnvironment.js';

function nodes(element) {
  if (!element || typeof element !== 'object') return [];
  return [element, ...[element.props?.children].flat(Infinity).flatMap(nodes)];
}

test('theme control renders accessible choices and changes the shared persisted preference', async () => {
  const env = themeEnvironment(); let focused = 0;
  const panel = { open: true, querySelector: () => ({ focus: () => focused++ }) };
  globalThis.__themeControlTest = {
    useEffect: () => {}, useId: () => 'test-theme', useRef: () => ({ current: panel }),
    useTheme: () => ({ ...env.store.getSnapshot(), setPreference: env.store.setPreference })
  };
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error',
    plugins: [{ name: 'theme-control-test', enforce: 'pre', transform(source, id) {
      if (!id.endsWith('/src/ThemeControl.jsx')) return;
      return source.replace("import React, { useEffect, useId, useRef } from 'react';", "import React from 'react'; const {useEffect,useId,useRef}=globalThis.__themeControlTest;")
        .replace("import { useTheme } from './ThemeProvider.jsx';", "const {useTheme}=globalThis.__themeControlTest;");
    } }]
  });
  try {
    const { default: Control } = await vite.ssrLoadModule('/src/ThemeControl.jsx');
    const render = () => Control();
    const radios = tree => nodes(tree).filter(node => node.type === 'input' && node.props.type === 'radio');
    let tree = render();
    assert.equal(tree.type, 'details'); assert.ok(nodes(tree).find(node => node.type === 'summary'));
    assert.deepEqual(radios(tree).map(node => node.props.value), ['light', 'dark', 'system']);
    assert.equal(new Set(radios(tree).map(node => node.props.name)).size, 1, 'native radio group supports arrow-key selection');
    assert.equal(radios(tree).find(node => node.props.value === 'system').props.checked, true);
    radios(tree).find(node => node.props.value === 'dark').props.onChange();
    tree = render();
    assert.equal(env.attributes['data-theme'], 'dark'); assert.equal(env.values.get(env.store.storageKey), 'dark');
    assert.match(renderToStaticMarkup(tree), /Appearance: Dark Mode, currently dark mode/);
    assert.equal(radios(tree).find(node => node.props.value === 'dark').props.checked, true);
    radios(tree).find(node => node.props.value === 'light').props.onChange(); assert.equal(env.attributes['data-theme'], 'light');
    radios(render()).find(node => node.props.value === 'system').props.onChange();
    env.system(true); assert.equal(env.attributes['data-theme'], 'dark');
    assert.match(renderToStaticMarkup(render()), /Currently using Dark Mode/);
    let prevented = false;
    render().props.onKeyDown({ key: 'Escape', preventDefault: () => { prevented = true; } });
    assert.equal(panel.open, false); assert.equal(focused, 1); assert.equal(prevented, true);
    const outside = { open: true, contains: () => false };
    render().props.onBlur({ currentTarget: outside, relatedTarget: {} }); assert.equal(outside.open, false);
  } finally { await vite.close(); env.store.destroy(); delete globalThis.__themeControlTest; }
});

test('theme provider supports public and dashboard rendering without browser-only storage access', async () => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error' });
  try {
    const { ThemeProvider } = await vite.ssrLoadModule('/src/ThemeProvider.jsx');
    const { default: Control } = await vite.ssrLoadModule('/src/ThemeControl.jsx');
    const html = renderToStaticMarkup(React.createElement(ThemeProvider, null, React.createElement(Control)));
    for (const text of ['Light Mode', 'Dark Mode', 'System Default']) assert.ok(html.includes(text));
    assert.match(html, /Appearance: System Default/);
  } finally { await vite.close(); }
});
