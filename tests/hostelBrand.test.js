import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('shared brand uses the uploaded logo, accessible text, and matching PNG favicon', async () => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error' });
  try {
    const { default: Brand } = await vite.ssrLoadModule('/src/HostelBrand.jsx');
    const html = renderToStaticMarkup(React.createElement(Brand));
    assert.match(html, /src="\/images\/smart-university-hostel-logo\.png"/);
    assert.match(html, /alt=""/);
    assert.match(html, /Smart university Hostel/);
    assert.match(html, /Smart living, simplified management/);
    assert.doesNotMatch(html, /<svg/);
    const icon = fs.readFileSync(new URL('../public/images/smart-university-hostel-logo.png', import.meta.url));
    assert.deepEqual([...icon.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const document = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.match(document, /<title>Smart university Hostel<\/title>/);
    assert.match(document, /<link rel="icon" type="image\/png" href="\/images\/smart-university-hostel-logo\.png"\/>/);
  } finally { await vite.close(); }
});

test('authenticated Student, Sub-Warden and Admin shells all render the shared logo', async () => {
  const previousWindow = globalThis.window, previousStorage = globalThis.localStorage;
  let role = 'student', firstBoolean;
  globalThis.__brandShellHooks = {
    useEffect() {}, useMemo: callback => callback(),
    useState(initial) {
      if (initial === null) return [{ id: 'synthetic-user', fullName: 'Test User', role, hostelType: 'female', assignedVilla: 'Villa 1' }, () => {}];
      if (initial === false && firstBoolean) { firstBoolean = false; return [true, () => {}]; }
      return [typeof initial === 'function' ? initial() : initial, () => {}];
    }
  };
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error',
    plugins: [{ name: 'authenticated-brand-shell', enforce: 'pre', transform(source, id) {
      if (id.endsWith('/src/App.jsx')) return source.replace("import React,{useEffect,useMemo,useState} from 'react';", "import React from 'react'; const {useEffect,useMemo,useState}=globalThis.__brandShellHooks;");
    } }]
  });
  try {
    const { default: App } = await vite.ssrLoadModule('/src/App.jsx');
    for (role of ['student', 'warden', 'admin']) {
      firstBoolean = true;
      globalThis.window = { location: { pathname: `/${role}/dashboard`, search: '' }, history: { pushState() {} } };
      const html = renderToStaticMarkup(React.createElement(App));
      assert.match(html, /class="brand"/);
      assert.match(html, /src="\/images\/smart-university-hostel-logo\.png"/);
      assert.match(html, /Smart university Hostel/);
      assert.match(html, /Smart living, simplified management/);
      assert.match(html, /Appearance: System Default/);
      assert.doesNotMatch(html, /Checking your secure session/);
    }
  } finally {
    await vite.close(); globalThis.window = previousWindow; globalThis.localStorage = previousStorage;
    delete globalThis.__brandShellHooks;
  }
});
