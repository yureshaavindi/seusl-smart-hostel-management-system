import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appSource = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const publicSiteSource = fs.readFileSync(new URL('../src/PublicSite.jsx', import.meta.url), 'utf8');

test('Admin Settings no longer exposes the localStorage-only annual fee editor', () => {
  const settingsCase = appSource.match(/case 'Settings':[\s\S]*?case 'Registration Number Requests'/)?.[0] || '';
  assert.match(settingsCase, /Admin Dashboard → Payment Settings/);
  assert.doesNotMatch(settingsCase, /annual room fee · LKR/);
  assert.doesNotMatch(settingsCase, /settings\.fees\?\./);
  assert.doesNotMatch(settingsCase, /public contact information/i);
});

test('Home fee settings refresh on demand and periodically without replacing valid data on failure', () => {
  const homeSource = publicSiteSource.match(/function HomePage\([\s\S]*?\n\nfunction RoomsPage/)?.[0] || '';
  assert.match(homeSource, /apiRequest\('\/public\/payment-settings'\)/);
  assert.match(homeSource, /portal-payment-settings-refresh/);
  assert.match(homeSource, /setInterval\(\(\)=>void load\(\),15000\)/);
  assert.match(homeSource, /Previously loaded values are still shown/);
  assert.match(homeSource, /clearInterval\(timer\)/);
  assert.match(homeSource, /removeEventListener\('portal-payment-settings-refresh'/);
  assert.doesNotMatch(homeSource, /defaultPublicFees\.map/);
});
