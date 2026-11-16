import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import userEvent from '@testing-library/user-event';
import { createServer } from 'vite';

export async function domEnvironment(t, fetch) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  const previous = new Map(), scrolls = [];
  dom.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  dom.window.HTMLElement.prototype.scrollIntoView = function (options) { scrolls.push({ element: this, options }); };
  dom.window.confirm = () => true;
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, FormData: dom.window.FormData, Event: dom.window.Event,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true, ...(fetch ? { fetch } : {}) })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'error' });
  t.after(async () => {
    await act(async () => root.unmount()); await vite.close(); dom.window.close();
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  });
  return { dom, vite, scrolls, user: userEvent.setup({ document: dom.window.document }),
    render: element => act(async () => { root.render(element); }),
    interact: action => act(action),
    async mount(path, name = 'default', props = {}) { const module = await vite.ssrLoadModule(path); await act(async () => root.render(React.createElement(module[name], props))); }
  };
}
