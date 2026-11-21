import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

function nodes(element) {
  if (!element || typeof element !== 'object') return [];
  if (element.type?.name === 'ProfileField') return nodes(element.type(element.props));
  return [element, ...[element.props?.children].flat(Infinity).flatMap(nodes)];
}
const settle = () => new Promise(resolve => setImmediate(resolve));

async function fixture(t, fetch) {
  const previousFetch = globalThis.fetch, previousWindow = globalThis.window;
  const slots = []; let cursor = 0, effects = [], timer;
  const redirects = [], notices = [];
  globalThis.fetch = fetch;
  globalThis.window = {
    confirm: () => true, matchMedia: () => ({ matches: true }), addEventListener() {}, removeEventListener() {},
    dispatchEvent: event => notices.push(event.type), setTimeout: callback => { timer = callback; return 1; }, clearTimeout() {},
    setInterval() { return 1; }, clearInterval() {},
    location: { search: '', assign: path => redirects.push(path) }
  };
  globalThis.__profileHooks = {
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useRef(initial) { const index = cursor++; return slots[index] ||= { current: initial }; },
    useMemo(callback) { cursor++; return callback(); },
    useEffect(effect, dependencies) { const index = cursor++; if (!slots[index] || dependencies.some((value, i) => value !== slots[index][i])) effects.push(effect); slots[index] = dependencies; }
  };
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error',
    plugins: [{ name: 'profile-test-hooks', enforce: 'pre', transform(source, id) {
      if (['MyProfile.jsx', 'AccountPassword.jsx', 'AdminRegistrationNumberRequests.jsx', 'AdminFeeRecords.jsx', 'WardenFeeRecords.jsx'].some(name => id.endsWith('/src/' + name))) {
        return source.replace(/import React, \{ ([^}]+) \} from 'react';/, (_, names) => `import React from 'react'; const { ${names} } = globalThis.__profileHooks;`);
      }
    } }]
  });
  t.after(async () => { await vite.close(); globalThis.fetch = previousFetch; globalThis.window = previousWindow; delete globalThis.__profileHooks; });
  return { vite, redirects, notices, runTimer: () => timer?.(),
    render(Component, props = {}) { cursor = 0; return Component(props); },
    flush() { const pending = effects; effects = []; pending.forEach(effect => effect()); }
  };
}

for (const name of ['AdminFeeRecords', 'WardenFeeRecords']) {
  test(`${name} shows the current identifier and preserves the historical demo snapshot`, async t => {
    const transaction = { _id: 'demo', student: { fullName: 'Updated Student', registrationNumber: 'CURRENT/002' }, registrationNumber: 'HISTORY/001',
      transactionId: 'demo-transaction', hostelType: 'female', villa: 'Villa 1', academicYear: '2026/2027', amount: 500, status: 'Success' };
    const data = { academicYear: '2026/2027', villa: 'Villa 1', hostelType: 'female', obligations: [], payments: [], demoTransactions: [transaction] };
    const before = JSON.stringify(data);
    const f = await fixture(t, async () => { throw new Error('Rendering must not write payment records'); });
    globalThis.__profileHooks.useState = initial => [initial === null ? data : initial === true ? false : Array.isArray(initial) ? [transaction] : typeof initial === 'function' ? initial() : initial, () => {}];
    globalThis.__profileHooks.useEffect = () => {};
    const { default: Component } = await f.vite.ssrLoadModule(`/src/${name}.jsx`);
    const html = renderToStaticMarkup(f.render(Component));
    assert.match(html, /CURRENT\/002/);
    assert.match(html, /At transaction: HISTORY\/001/);
    assert.equal(JSON.stringify(data), before);
  });
}

for (const role of ['student', 'warden', 'admin']) {
  test(`${role} profile edits validate fields, save only permitted data, and refresh dashboard state`, async t => {
    let saved;
    const profile = { id: 'synthetic-user', role, fullName: 'Original Name', email: 'original@gmail.com', phone: '+94770000000', address: 'Original address', registrationNumber: role === 'warden' ? 'SW/F/V1/01' : 'TEST/ID', updatedAt: '2026-01-01T00:00:00.000Z' };
    const f = await fixture(t, async (_url, options) => {
      if (options.method === 'PATCH') { saved = JSON.parse(options.body); return Response.json({ success: true, profile: { ...profile, ...saved }, message: 'Your profile was updated.' }); }
      return Response.json({ success: true, profile });
    });
    const { default: Component } = await f.vite.ssrLoadModule('/src/MyProfile.jsx');
    const updated = [], props = { user: { id: profile.id }, onUpdate: value => updated.push(value) };
    const render = () => f.render(Component, props);
    render(); f.flush(); await settle();
    let tree = render();
    nodes(tree.props.children[0]).find(node => node.type === 'button' && node.props.children === 'Edit Profile').props.onClick();
    tree = render();
    const change = (id, value) => nodes(render().props.children[0]).find(node => node.props.id === id && node.props.onChange).props.onChange({ target: { value } });
    change('profile-fullName', 'x');
    await nodes(render().props.children[0]).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    tree = render(); assert.match(renderToStaticMarkup(tree.props.children[0]), /profile-fullName-error/); assert.equal(saved, undefined);
    change('profile-fullName', 'Updated Name');
    assert.doesNotMatch(renderToStaticMarkup(render().props.children[0]), /profile-fullName-error/);
    await nodes(render().props.children[0]).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    tree = render(); assert.match(renderToStaticMarkup(tree.props.children[0]), /Your profile was updated/);
    assert.deepEqual(Object.keys(saved).sort(), ['address','email','expectedUpdatedAt','fullName','phone']);
    assert.equal(saved.fullName, 'Updated Name'); assert.equal(updated.at(-1).fullName, 'Updated Name');
    assert.ok(f.notices.includes('portal-notifications-refresh'));
  });
}

test('password form validates confirmation, reports current-password errors, and redirects only after success', async t => {
  const posts = []; let correct = false;
  const f = await fixture(t, async (_url, options) => {
    posts.push(JSON.parse(options.body));
    return correct ? Response.json({ success: true, message: 'Password changed. Sign in again.' })
      : Response.json({ message: 'Current password is incorrect.', fieldErrors: { currentPassword: 'Current password is incorrect.' } }, { status: 400 });
  });
  const { default: Component } = await f.vite.ssrLoadModule('/src/AccountPassword.jsx');
  const render = () => f.render(Component);
  const submit = async () => { await nodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); };
  const change = (key, value) => nodes(render()).find(node => node.props.id === `password-${key}` && node.props.onChange).props.onChange({ target: { value } });
  render(); f.flush(); await submit();
  assert.equal(posts.length, 0);
  assert.match(renderToStaticMarkup(render()), /password-confirmPassword-error/);
  change('currentPassword', 'CurrentPassword1'); change('newPassword', 'NextPassword2'); change('confirmPassword', 'MismatchPassword3');
  await submit(); assert.equal(posts.length, 0);
  change('confirmPassword', 'NextPassword2');
  globalThis.window.confirm = () => false;
  await submit(); assert.equal(posts.length, 0, 'confirmation is mandatory');
  globalThis.window.confirm = () => true;
  await submit(); assert.match(renderToStaticMarkup(render()), /Current password is incorrect/); assert.equal(f.redirects.length, 0);
  correct = true; change('currentPassword', 'CorrectPassword1'); await submit();
  assert.deepEqual(posts.at(-1), { currentPassword: 'CorrectPassword1', newPassword: 'NextPassword2' });
  assert.match(renderToStaticMarkup(render()), /Password changed/);
  f.runTimer(); assert.deepEqual(f.redirects, ['/login']);
});

test('Admin review confirms decisions and refreshes stale versions before retrying', async t => {
  const item = { _id: 'synthetic-request', user: { fullName: 'Test Student' }, role: 'student', status: 'Pending', currentRegistrationNumber: 'SEU/IS/21/ICT/001', requestedRegistrationNumber: 'SEU/IS/21/ICT/002', reason: 'Correct a typo', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  const posts = []; let loads = 0;
  const f = await fixture(t, async (_url, options) => {
    if (options.method === 'PATCH') { posts.push(JSON.parse(options.body)); return Response.json({ message: 'Request already changed.' }, { status: 409 }); }
    loads++; return Response.json({ requests: [{ ...item, updatedAt: loads > 1 ? '2026-01-02T00:00:00.000Z' : item.updatedAt }], pagination: { totalPages: 1 } });
  });
  const { default: Component } = await f.vite.ssrLoadModule('/src/AdminRegistrationNumberRequests.jsx');
  const render = () => f.render(Component);
  render(); f.flush(); await settle();
  const button = decision => nodes(render()).find(node => node.type === 'button' && node.props.children === decision);
  globalThis.window.confirm = () => false; await button('Approve').props.onClick(); assert.equal(posts.length, 0);
  globalThis.window.confirm = () => true; await button('Approve').props.onClick();
  assert.equal(posts[0].decision, 'Approved'); assert.equal(loads, 2);
  await button('Reject').props.onClick();
  assert.equal(posts[1].decision, 'Rejected'); assert.equal(posts[1].expectedUpdatedAt, '2026-01-02T00:00:00.000Z');
  assert.match(renderToStaticMarkup(render()), /View request details/);
});

for (const role of ['student', 'warden', 'admin']) {
  test(`${role} registration number form uses the correct authorized workflow`, async t => {
    const user = { id: 'synthetic-user', role, gender: 'Female', hostelType: 'female', assignedVilla: 'Villa 1', registrationNumber: role === 'warden' ? 'SW/F/V1/01' : role === 'admin' ? 'ADMIN/OLD' : 'SEU/IS/21/ICT/001' };
    const requested = role === 'warden' ? 'SW/F/V1/02' : role === 'admin' ? 'ADMIN/NEW' : 'SEU/IS/21/ICT/002';
    const posts = [], updates = []; let pending = false;
    const f = await fixture(t, async (url, options) => {
      if (options.method === 'POST' || options.method === 'PATCH') {
        posts.push({ url, body: JSON.parse(options.body) }); pending = true;
        return Response.json({ success: true, message: role === 'admin' ? 'Your registration number was updated.' : 'Your request is pending administrator approval.', ...(role === 'admin' ? { profile: { ...user, registrationNumber: requested } } : {}) });
      }
      return Response.json({ requests: pending ? [{ _id: 'request', status: 'Pending', currentRegistrationNumber: user.registrationNumber, requestedRegistrationNumber: requested, reason: 'Correct a typo' }] : [], pagination: { totalPages: 1 } });
    });
    const { RegistrationNumberPanel: Component } = await f.vite.ssrLoadModule('/src/MyProfile.jsx');
    const render = () => f.render(Component, { user, onChanged: value => updates.push(value) });
    render(); f.flush(); await settle();
    assert.equal(nodes(render()).find(node => node.props.id === 'identifier-current').props.readOnly, true);
    const submit = () => nodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await submit(); assert.equal(posts.length, 0);
    assert.match(renderToStaticMarkup(render()), /identifier-new-error/);
    const set = (id, value) => nodes(render()).find(node => node.props.id === id && node.props.onChange).props.onChange({ target: { value } });
    set('identifier-new', requested);
    set(role === 'admin' ? 'identifier-password' : 'identifier-reason', role === 'admin' ? 'CorrectPassword1' : 'Correct a typo');
    await submit(); assert.equal(posts.length, 1);
    if (role === 'admin') {
      assert.equal(posts[0].url, '/api/profile/registration-number');
      assert.deepEqual(posts[0].body, { registrationNumber: requested, currentPassword: 'CorrectPassword1' });
      assert.equal(updates[0].registrationNumber, requested);
    } else {
      assert.equal(posts[0].url, '/api/profile/registration-number-requests');
      assert.deepEqual(posts[0].body, { requestedRegistrationNumber: requested, reason: 'Correct a typo' });
      assert.equal(user.registrationNumber, role === 'warden' ? 'SW/F/V1/01' : 'SEU/IS/21/ICT/001');
      assert.match(renderToStaticMarkup(render()), /already have a pending request/);
      assert.equal(nodes(render()).find(node => node.props.id === 'identifier-new').props.disabled, true);
    }
  });
}
