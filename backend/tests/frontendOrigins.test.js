import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedFrontendOrigins } from '../src/config/frontendOrigins.js';
import { createApp } from '../src/app.js';

const interfaces = { wifi: [{ address: '192.168.8.100', internal: false }], loopback: [{ address: '127.0.0.1', internal: true }] };

test('development allows the current LAN host on configured frontend ports only', () => {
  const origins = allowedFrontendOrigins(undefined, false, interfaces);
  assert.ok(origins.has('http://localhost:5173'));
  assert.ok(origins.has('http://192.168.8.100:5173'));
  assert.ok(origins.has('http://192.168.8.100:5174'));
  for (const origin of ['http://192.168.8.101:5173', 'http://192.168.8.100:9999', 'https://evil.example', 'null']) assert.equal(origins.has(origin), false);
});

test('production never expands the configured origin allowlist', () => {
  const origins = allowedFrontendOrigins('https://hostel.example,http://localhost:5173', true, interfaces);
  assert.deepEqual([...origins], ['https://hostel.example', 'http://localhost:5173']);
});

test('production without an explicit allowlist does not fall back to localhost', () => {
  for (const configured of [undefined, '', '   ', ',']) {
    assert.equal(allowedFrontendOrigins(configured, true, interfaces).size, 0);
  }
});

test('custom ports are respected and hosted origins do not authorize LAN access', () => {
  assert.deepEqual([...allowedFrontendOrigins('https://hostel.example', false, interfaces)], ['https://hostel.example']);
  const origins = allowedFrontendOrigins('http://localhost:5180', false, interfaces);
  assert.ok(origins.has('http://192.168.8.100:5180'));
  assert.equal(origins.has('http://192.168.8.100:5173'), false);
});

test('public and loopback interfaces are not added as network frontend origins', () => {
  const origins = allowedFrontendOrigins(undefined, false, { other: [
    { address: '203.0.113.1', internal: false }, { address: '127.0.0.1', internal: true }, { address: '::1', internal: true }
  ] });
  assert.deepEqual([...origins], ['http://localhost:5173', 'http://localhost:5174']);
});

test('production CORS rejects LAN and hostile origins while retaining credentials for the allowed frontend', async t => {
  const previousMode = process.env.NODE_ENV, previousOrigins = process.env.FRONTEND_ORIGINS;
  process.env.NODE_ENV = 'production';
  process.env.FRONTEND_ORIGINS = 'https://hostel.example';
  const server = createApp().listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    if (previousMode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousMode;
    if (previousOrigins === undefined) delete process.env.FRONTEND_ORIGINS; else process.env.FRONTEND_ORIGINS = previousOrigins;
  });
  await new Promise(resolve => server.once('listening', resolve));
  for (const origin of ['http://localhost:5173', 'http://192.168.8.100:5173', 'https://evil.example', 'null']) {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/api/health`, { headers: { Origin: origin } });
    assert.equal(result.status, 403);
  }
  const result = await fetch(`http://127.0.0.1:${server.address().port}/api/health`, { headers: { Origin: 'https://hostel.example' } });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('access-control-allow-origin'), 'https://hostel.example');
  assert.equal(result.headers.get('access-control-allow-credentials'), 'true');
  const preflight = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
    method: 'OPTIONS', headers: {
      Origin: 'https://hostel.example', 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type'
    }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://hostel.example');
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
});

test('production with no frontend origins denies browsers and permits origin-less health checks', async t => {
  const previousMode = process.env.NODE_ENV, previousOrigins = process.env.FRONTEND_ORIGINS;
  process.env.NODE_ENV = 'production';
  delete process.env.FRONTEND_ORIGINS;
  const server = createApp().listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    if (previousMode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousMode;
    if (previousOrigins === undefined) delete process.env.FRONTEND_ORIGINS; else process.env.FRONTEND_ORIGINS = previousOrigins;
  });
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/health`;
  const blocked = await fetch(url, { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(blocked.status, 403);
  assert.deepEqual(await blocked.json(), { success: false, message: 'Request origin is not allowed.' });
  const health = await fetch(url);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('access-control-allow-origin'), null);
});
