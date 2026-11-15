import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import postcss from 'postcss';
import { themeEnvironment } from './helpers/themeEnvironment.js';

const key = 'seusl-hostel-theme';
test('saved Light/Dark preferences apply synchronously before the application paints', () => {
  for (const saved of ['light', 'dark']) {
    const env = themeEnvironment({ saved, dark: saved === 'light' });
    assert.equal(env.attributes['data-theme'], saved);
    assert.equal(env.attributes['data-theme-preference'], saved);
    assert.equal(env.document.documentElement.style.colorScheme, saved);
    assert.equal(env.store.getSnapshot().preference, saved);
    assert.equal(env.attributes.meta, saved === 'dark' ? '#24201c' : '#fffdfa');
  }
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const bootstrap = html.match(/<script\s+src="\/theme-init\.js"[^>]*>/)?.[0];
  assert.ok(bootstrap, 'the pre-paint bootstrap must be included');
  assert.doesNotMatch(bootstrap, /\b(?:async|defer)\b|type="module"/);
  assert.ok(html.indexOf('src="/theme-init.js"') < html.indexOf('rel="stylesheet"'));
  assert.ok(html.indexOf('src="/theme-init.js"') < html.indexOf('type="module"'));
});

test('switching saves only the theme key and survives a fresh page load', () => {
  const env = themeEnvironment(); let renders = 0;
  const unsubscribe = env.store.subscribe(() => renders++);
  env.store.setPreference('dark');
  assert.equal(env.values.get(key), 'dark'); assert.equal(env.values.get('unrelated-account-data'), 'unchanged');
  assert.equal(env.attributes['data-theme'], 'dark'); assert.equal(renders, 1);
  assert.equal(themeEnvironment({ saved: env.values.get(key) }).attributes['data-theme'], 'dark');
  const snapshot = env.store.getSnapshot(); env.store.setPreference('dark');
  assert.equal(env.store.getSnapshot(), snapshot, 'unchanged snapshots must be stable for React');
  unsubscribe(); env.store.setPreference('light'); assert.equal(renders, 1);
  assert.ok(env.writes.every(([name]) => name === key));
});

test('System mode tracks OS changes, while explicit preferences stay fixed', () => {
  for (const legacy of [false, true]) {
    const env = themeEnvironment({ dark: true, legacy });
    assert.equal(env.store.getSnapshot().preference, 'system'); assert.equal(env.attributes['data-theme'], 'dark');
    env.system(false); assert.equal(env.attributes['data-theme'], 'light');
    env.store.setPreference('dark'); env.system(false); assert.equal(env.attributes['data-theme'], 'dark');
    env.store.setPreference('system'); assert.equal(env.attributes['data-theme'], 'light');
    env.system(true); assert.equal(env.attributes['data-theme'], 'dark');
    env.reloadScript(); assert.equal(env.mediaListeners.size, 1); assert.equal(env.storageListeners.size, 1);
    env.store.destroy(); assert.equal(env.mediaListeners.size, 0); assert.equal(env.storageListeners.size, 0);
  }
});

test('cross-tab changes, invalid preferences and unavailable storage are handled safely', () => {
  const env = themeEnvironment({ saved: 'invalid', dark: true });
  assert.equal(env.store.getSnapshot().preference, 'system');
  env.external('light'); assert.equal(env.attributes['data-theme'], 'light');
  env.external(null); assert.equal(env.store.getSnapshot().preference, 'system'); assert.equal(env.attributes['data-theme'], 'dark');
  assert.equal(env.writes.length, 0, 'storage events must not cause write loops');
  const blocked = themeEnvironment({ blocked: true });
  assert.doesNotThrow(() => blocked.store.setPreference('dark'));
  assert.equal(blocked.attributes['data-theme'], 'dark');
});

test('theme text, buttons and semantic alerts maintain readable contrast in both palettes', () => {
  const root = postcss.parse(fs.readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8'));
  const palettes = {};
  root.walkRules(rule => { if (rule.selector === ':root' || rule.selector === ':root[data-theme="dark"]') {
    const values = {}; rule.walkDecls(decl => { values[decl.prop] = decl.value; }); palettes[rule.selector] = values;
  } });
  function luminance(hex) {
    const rgb = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return rgb.reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  }
  for (const name of Object.keys(palettes)) {
    const palette = { ...palettes[':root'], ...palettes[name] };
    for (const [foreground, background] of [
      ['text','page'], ['text','raised'], ['text-secondary','surface'], ['text-muted','raised'], ['link','surface'],
      ['on-primary','primary'], ['on-danger','danger-button'], ['success-text','success-bg'], ['error-text','error-bg'], ['warning-text','warning-bg'], ['footer-muted','footer']
    ]) {
      const values = [luminance(palette[`--color-${foreground}`]), luminance(palette[`--color-${background}`])].sort((a,b) => a-b);
      assert.ok((values[1] + .05) / (values[0] + .05) >= 4.5, `${name}: ${foreground}/${background}`);
    }
  }
});
