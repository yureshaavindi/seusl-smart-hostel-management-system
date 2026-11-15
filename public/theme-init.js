/* Apply appearance before styles paint; React consumes this same store. */
(function initializeTheme(window, document) {
  'use strict';
  if (window.__SEUSL_THEME__) return;
  var storageKey = 'seusl-hostel-theme';
  var media = null;
  try { if (typeof window.matchMedia === 'function') media = window.matchMedia('(prefers-color-scheme: dark)'); } catch (_) { /* Explicit preferences still work. */ }
  var listeners = new Set();
  function normalize(value) { return value === 'light' || value === 'dark' ? value : 'system'; }
  function readPreference() {
    try { return normalize(window.localStorage.getItem(storageKey)); } catch (_) { return 'system'; }
  }
  var preference = readPreference();
  var snapshot;
  function publish() {
    var resolved = preference === 'system' ? (media && media.matches ? 'dark' : 'light') : preference;
    if (snapshot && snapshot.preference === preference && snapshot.resolvedTheme === resolved) return;
    snapshot = Object.freeze({ preference: preference, resolvedTheme: resolved });
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-theme-preference', preference);
    document.documentElement.style.colorScheme = resolved;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#24201c' : '#fffdfa');
    listeners.forEach(function (listener) { listener(); });
  }
  function setPreference(value) {
    preference = normalize(value);
    try { window.localStorage.setItem(storageKey, preference); } catch (_) { /* Session-only appearance still works. */ }
    publish();
  }
  function onSystemChange() { if (preference === 'system') publish(); }
  function onStorage(event) {
    if (event.key === storageKey || event.key === null) { preference = readPreference(); publish(); }
  }
  if (media) {
    if (media.addEventListener) media.addEventListener('change', onSystemChange);
    else if (media.addListener) media.addListener(onSystemChange);
  }
  window.addEventListener('storage', onStorage);
  window.__SEUSL_THEME__ = Object.freeze({
    storageKey: storageKey,
    getSnapshot: function () { return snapshot; },
    setPreference: setPreference,
    subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
    destroy: function () {
      if (media && media.removeEventListener) media.removeEventListener('change', onSystemChange);
      else if (media && media.removeListener) media.removeListener(onSystemChange);
      window.removeEventListener('storage', onStorage); listeners.clear();
    }
  });
  publish();
})(window, document);
