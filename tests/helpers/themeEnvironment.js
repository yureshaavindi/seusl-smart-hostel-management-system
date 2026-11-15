import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('../../public/theme-init.js', import.meta.url), 'utf8');
const key = 'seusl-hostel-theme';
export function themeEnvironment({ saved, dark = false, blocked = false, legacy = false } = {}) {
  const values = new Map([['unrelated-account-data', 'unchanged']]); if (saved !== undefined) values.set(key, saved);
  const attributes = {}, writes = [], mediaListeners = new Set(), storageListeners = new Set();
  const media = { matches: dark };
  if (legacy) { media.addListener = listener => mediaListeners.add(listener); media.removeListener = listener => mediaListeners.delete(listener); }
  else { media.addEventListener = (_name, listener) => mediaListeners.add(listener); media.removeEventListener = (_name, listener) => mediaListeners.delete(listener); }
  const document = {
    documentElement: { style: {}, setAttribute: (name, value) => { attributes[name] = value; } },
    querySelector: () => ({ setAttribute: (_name, value) => { attributes.meta = value; } })
  };
  const window = {
    localStorage: { getItem(name) { if (blocked) throw new Error('Storage blocked'); return values.get(name) ?? null; },
      setItem(name, value) { if (blocked) throw new Error('Storage blocked'); values.set(name, value); writes.push([name, value]); } },
    matchMedia: query => { assert.equal(query, '(prefers-color-scheme: dark)'); return media; },
    addEventListener: (_name, listener) => storageListeners.add(listener), removeEventListener: (_name, listener) => storageListeners.delete(listener)
  };
  const context = vm.createContext({ window, document }); vm.runInContext(source, context);
  return { window, document, attributes, values, writes, mediaListeners, storageListeners, store: window.__SEUSL_THEME__,
    reloadScript: () => vm.runInContext(source, context),
    system(value) { media.matches = value; for (const listener of mediaListeners) listener({ matches: value }); },
    external(value) { if (value === null) values.delete(key); else values.set(key, value); for (const listener of storageListeners) listener({ key, newValue: value }); }
  };
}
