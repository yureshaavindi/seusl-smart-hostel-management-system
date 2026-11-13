import test from 'node:test';
import assert from 'node:assert/strict';
import { apiRequest } from '../src/api/client.js';

test('authentication requests keep relative API URLs and include session cookies', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json' }
    });
  };
  try {
    await apiRequest('/auth/login', { method: 'POST', body: { role: 'student' } });
    await apiRequest('auth/me');
    await apiRequest('/auth/logout', { method: 'POST' });
    assert.deepEqual(requests.map(item => item.url), ['/api/auth/login', '/api/auth/me', '/api/auth/logout']);
    for (const { options } of requests) assert.equal(options.credentials, 'include');
    assert.equal(requests[0].options.method, 'POST');
    assert.equal(requests[0].options.headers.get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(requests[0].options.body), { role: 'student' });
    assert.equal(requests[2].options.method, 'POST');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('server errors expose the safe request reference for support', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: false,
    message: 'Internal server error.',
    requestId: 'safe-reference-123'
  }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  try {
    await assert.rejects(apiRequest('/student/fees'), error => {
      assert.equal(error.status, 500);
      assert.equal(error.requestId, 'safe-reference-123');
      assert.equal(error.message, 'The server could not complete this request. Reference: safe-reference-123');
      return true;
    });

    test('rate limit errors expose Retry-After countdown seconds', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => new Response(JSON.stringify({
        success: false,
        message: 'Too many login attempts. Try again later.',
        retryAfterSeconds: 120
      }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '120' }
      });
      try {
        await assert.rejects(apiRequest('/auth/login', { method: 'POST', body: {} }), error => {
          assert.equal(error.status, 429);
          assert.equal(error.retryAfterSeconds, 120);
          assert.match(error.message, /Too many login attempts/);
          return true;
        });
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
