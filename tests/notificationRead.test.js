import test from 'node:test';
import assert from 'node:assert/strict';
import { markNotificationRead } from '../src/api/notifications.js';

test('markNotificationRead persists first and refreshes the unread badge', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const events = [];
  let request;
  globalThis.window = { dispatchEvent: event => events.push(event.type) };
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({
      success: true,
      notification: { id: 'notice-1', readAt: '2026-11-08T00:00:00.000Z' }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  try {
    const result = await markNotificationRead('notice/1');
    assert.equal(request.url, '/api/notifications/notice%2F1/read');
    assert.equal(request.options.method, 'PATCH');
    assert.equal(result.notification.readAt, '2026-11-08T00:00:00.000Z');
    assert.deepEqual(events, ['portal-notifications-refresh']);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('markNotificationRead does not signal success when the API fails', async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const events = [];
  globalThis.window = { dispatchEvent: event => events.push(event.type) };
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: false, message: 'Notification not found.'
  }), { status: 404, headers: { 'Content-Type': 'application/json' } });

  try {
    await assert.rejects(markNotificationRead('missing'), /Notification not found/);
    assert.deepEqual(events, []);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});
