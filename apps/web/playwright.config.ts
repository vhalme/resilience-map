import { defineConfig, devices } from '@playwright/test';

// Smoke test of the web app alone: the API is stubbed per test, so no database is needed.
export default defineConfig({
  testDir: 'e2e',
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://localhost:5181' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm exec vite --port 5181 --strictPort',
    url: 'http://localhost:5181',
    // Never reuse whatever happens to listen on the port: it may be another app.
    reuseExistingServer: false,
  },
});
