import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';

test('public pages and demo dashboards render without a blank screen', async () => {
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  globalThis.window = { location: { pathname: '/' }, history: { pushState() {} } };
  const vite = await createServer({ server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error' });
  try {
    const { default: App } = await vite.ssrLoadModule('/src/App.jsx');
    const routes = ['/', '/about', '/rooms', '/how-to-use', '/contact', '/emergency', '/register', '/register/student', '/register/warden', '/register/submitted', '/login', '/forgot-password', '/admin-recovery', '/reset-password', '/student/dashboard', '/student/applications', '/student/messages', '/warden/dashboard', '/warden/rooms', '/warden/messages', '/admin/dashboard', '/admin/registrations', '/admin/password-reset-requests', '/student/profile', '/warden/profile', '/admin/profile', '/admin/registration-number-requests'];
    const htmlByRoute = new Map();
    for (const path of routes) {
      window.location.pathname = path;
      const html = renderToString(React.createElement(App));
      if (/^\/(student|warden|admin)(?:\/|$)/.test(path)) assert.match(html, /Checking your secure session/);
      else {
        assert.ok(html.length > 500, `${path} should render visible content`);
        assert.match(html, /src="\/images\/seusl-hostels-logo\.png"/, `${path} uses the shared public brand`);
        assert.match(html, /Smart Living, Simplified Management/);
        assert.match(html, /Appearance: System Default/);
      }
      htmlByRoute.set(path, html);
    }
    assert.match(htmlByRoute.get('/register'), /Who are you registering as\?/);
    assert.match(htmlByRoute.get('/register/student'), /<h1>Student Registration<\/h1>/);
    assert.doesNotMatch(htmlByRoute.get('/register/student'), /Sub-Warden registration number/);
    assert.match(htmlByRoute.get('/register/warden'), /<h1>Sub-Warden Registration<\/h1>/);
    assert.doesNotMatch(htmlByRoute.get('/register/warden'), /University registration number/);
    assert.doesNotMatch(htmlByRoute.get('/register/student'), /recovery PIN/i);
    assert.doesNotMatch(htmlByRoute.get('/register/warden'), /recovery PIN/i);
    assert.match(htmlByRoute.get('/forgot-password'), /Submit Password Reset Request/);
    assert.match(htmlByRoute.get('/forgot-password'), /administrator verification/);
    assert.doesNotMatch(htmlByRoute.get('/forgot-password'), /recovery PIN|Admin<\/option>/i);
    assert.match(htmlByRoute.get('/forgot-password'), /Sub-Warden/);
    assert.match(htmlByRoute.get('/admin-recovery'), /Admin Account Recovery/);
    assert.match(htmlByRoute.get('/reset-password'), /Create New Password/);
    assert.match(htmlByRoute.get('/reset-password'), /Update Password/);
    assert.doesNotMatch(htmlByRoute.get('/rooms'), /A\. Perera|F\. Nazeera|SEU\/IS\/21\/ICT\/10[12]/);
    assert.match(htmlByRoute.get('/emergency'), /tel:1990/);
    assert.match(htmlByRoute.get('/contact'), /South Eastern University of Sri Lanka/);
    assert.match(htmlByRoute.get('/contact'), /tel:\+94672255062/);
    assert.doesNotMatch(htmlByRoute.get('/contact'), /Office of the Vice Chancellor|vcseu@seu\.ac\.lk|\+94 67 2255138/);
    assert.match(htmlByRoute.get('/contact'), /registrar@seu\.ac\.lk/);
    assert.match(htmlByRoute.get('/contact'), /tel:\+94672255168/);
    assert.match(htmlByRoute.get('/contact'), /google\.com\/maps\/search/);
    assert.match(htmlByRoute.get('/contact'), /https:\/\/www\.seu\.ac\.lk/);
    assert.match(htmlByRoute.get('/contact'), /Contact Your Warden/);
    assert.match(htmlByRoute.get('/contact'), /Select hostel type/);
    assert.match(htmlByRoute.get('/contact'), /Select villa/);
    assert.doesNotMatch(htmlByRoute.get('/contact'), /Send a message|HOSTEL SYSTEM ENQUIRY|contact-message-form/);
    assert.match(htmlByRoute.get('/login'), /Pending accounts must wait for administrator review/);
  } finally {
    await vite.close();
    delete globalThis.window;
    delete globalThis.localStorage;
  }
});
