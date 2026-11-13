import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { trustedProxyAddresses } from '../src/config/trustedProxies.js';

function configuredApp(t, configured) {
  const previous = process.env.TRUST_PROXY_CIDRS;
  if (configured === undefined) delete process.env.TRUST_PROXY_CIDRS;
  else process.env.TRUST_PROXY_CIDRS = configured;
  t.after(() => {
    if (previous === undefined) delete process.env.TRUST_PROXY_CIDRS;
    else process.env.TRUST_PROXY_CIDRS = previous;
  });
  return createApp();
}

// Exercise Express's actual request accessors used by authentication limiters.
function request(app, peer, forwarded) {
  return Object.assign(Object.create(app.request), {
    app, socket: { remoteAddress: peer },
    headers: { host: 'api.example', 'x-forwarded-for': forwarded,
      'x-forwarded-proto': 'https', 'x-forwarded-host': 'forwarded.example' }
  });
}

test('proxy trust defaults off and ignores forwarded client IP, protocol and host', t => {
  const app = configuredApp(t, undefined);
  assert.equal(app.get('trust proxy'), false);
  const req = request(app, '203.0.113.10', '198.51.100.20');
  assert.equal(req.ip, '203.0.113.10');
  assert.equal(req.protocol, 'http');
  assert.equal(req.hostname, 'api.example');
});

test('only explicitly trusted proxies are followed; prepended client addresses are ignored', t => {
  const app = configuredApp(t, '10.20.0.0/24, 2001:db8:1234::/48');
  const req = request(app, '10.20.0.8', '192.0.2.99, 198.51.100.20, 10.20.0.9');
  assert.equal(req.ip, '198.51.100.20');
  assert.equal(req.protocol, 'https');
  assert.equal(req.hostname, 'forwarded.example');
  assert.equal(request(app, '10.20.0.8', '192.0.2.99, 198.51.100.21').ip, '198.51.100.21');
  assert.equal(request(app, '2001:db8:1234::1', '198.51.100.20').ip, '198.51.100.20');
  const untrusted = request(app, '203.0.113.10', '198.51.100.20, 10.20.0.9');
  assert.equal(untrusted.ip, '203.0.113.10');
  assert.equal(untrusted.protocol, 'http');
  assert.equal(untrusted.hostname, 'api.example');
});

test('proxy configuration accepts exact addresses but rejects blanket trust and malformed entries', t => {
  assert.deepEqual(trustedProxyAddresses('127.0.0.1, ::1'), ['127.0.0.1', '::1']);
  assert.equal(trustedProxyAddresses('  '), false);
  for (const value of ['true', '1', '*', '0.0.0.0/0', '::/0', '10.0.0.1/33', '::1/129', '10.0.0.1/', '10.0.0.1/24/2', '10.0.0.1,']) {
    assert.throws(() => trustedProxyAddresses(value), /TRUST_PROXY_CIDRS/);
  }
  assert.throws(() => configuredApp(t, 'true'), /TRUST_PROXY_CIDRS/);
});
