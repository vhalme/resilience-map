import { defineConfig } from '@playwright/test';

// Drives the built owner client (Electron) with Playwright (SPEC C8 acceptance).
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  reporter: [['list']],
});
