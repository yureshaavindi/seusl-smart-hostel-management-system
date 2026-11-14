import React, { createContext, useContext, useSyncExternalStore } from 'react';

const defaultSnapshot = Object.freeze({ preference: 'system', resolvedTheme: 'light' });
const fallbackStore = { getSnapshot: () => defaultSnapshot, subscribe: () => () => {}, setPreference() {} };
const ThemeContext = createContext({ ...defaultSnapshot, setPreference: fallbackStore.setPreference });

export function ThemeProvider({ children }) {
  const store = typeof window !== 'undefined' && window.__SEUSL_THEME__ || fallbackStore;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, fallbackStore.getSnapshot);
  return <ThemeContext.Provider value={{ ...snapshot, setPreference: store.setPreference }}>{children}</ThemeContext.Provider>;
}

export function useTheme() { return useContext(ThemeContext); }
