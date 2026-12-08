import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

/**
 * Builds the owner client (ADR 0022): main process, preload and window.
 *
 * Main and preload are bundled whole (externalizeDeps off): @resmap/crypto is TypeScript
 * in this workspace, and a bundle needs no node_modules in the packaged app. The preload is
 * CommonJS because a sandboxed preload cannot load an ES module.
 */

/** The window's Content-Security-Policy: no network at all in the built app. */
const PRODUCTION_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
/** Vite's dev server needs its own origin, websocket reloads and React's inline preamble. */
const DEV_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://localhost:*";

const csp = (dev: boolean): Plugin => ({
  name: 'owner-csp',
  transformIndexHtml: (html) => html.replace('%CSP%', dev ? DEV_CSP : PRODUCTION_CSP),
});

export default defineConfig(({ command }) => ({
  main: { build: { externalizeDeps: false } },
  preload: {
    build: {
      externalizeDeps: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: { plugins: [react(), csp(command === 'serve')] },
}));
