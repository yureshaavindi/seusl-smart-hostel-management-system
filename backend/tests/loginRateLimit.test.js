import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createLoginRateLimiter } from '../src/middleware/loginRateLimit.js';

test('login limits are role-specific, count only invalid credentials, and return Retry-After', async t => {
  const app = express();
  app.use(express.json());
  app.post('/login', createLoginRateLimiter({ windowMs: 60_000, limit: 2 }), (req, res) => {
    res.status(req.body.status).json({ success: req.body.status === 200 });
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const url = `http://127.0.0.1:${server.address().port}/login`;
  const login = (role, status) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, status })
  });

  assert.equal((await login('student', 401)).status, 401);
  assert.equal((await login('student', 200)).status, 200);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal((await login('student', 401)).status, 401);
  const limitedStudent = await login('student', 401);
  assert.equal(limitedStudent.status, 429);
  assert.ok(Number(limitedStudent.headers.get('Retry-After')) > 0);
  const limitedBody = await limitedStudent.json();
  assert.ok(limitedBody.retryAfterSeconds > 0);
  assert.match(limitedBody.message, /Too many login attempts/);

  assert.equal((await login('warden', 401)).status, 401, 'student attempts do not consume the warden limit');
  assert.equal((await login('admin', 401)).status, 401, 'student attempts do not consume the admin limit');
});
