import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // Retain Vite 5's browser targets after the tooling security upgrade.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14']
  },
  server: {
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET || 'http://localhost:4000',
        changeOrigin: true
      }
    }
  }
});
