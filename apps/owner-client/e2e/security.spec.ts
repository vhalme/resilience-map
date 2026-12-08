import { mkdtemp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

// ADR 0022 decision 4, checked in the running app: the window has no Node, sees only the
// preload's functions, cannot reach the network and cannot open windows.

const tv = JSON.parse(
  readFileSync(new URL('../../../protocol/test-vectors/v1.json', import.meta.url), 'utf8'),
) as { aggregator_list: unknown; keys: { government: { public: string } } };

let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  // OWNER_APP_EXECUTABLE runs the same checks against a packaged build
  const packaged = process.env.OWNER_APP_EXECUTABLE;
  app = await electron.launch({
    ...(packaged
      ? { executablePath: packaged, args: [] }
      : { args: [new URL('../out/main/index.js', import.meta.url).pathname] }),
    env: {
      ...process.env,
      RESMAP_OWNER_DATA_DIR: await mkdtemp(join(tmpdir(), 'owner-e2e-')),
      AGGREGATOR_LIST: JSON.stringify(tv.aggregator_list),
      GOVERNMENT_PUBLIC_KEYS: JSON.stringify({
        t: { organisation: 'Demo economy ministry (synthetic)', pub: tv.keys.government.public },
      }),
      ELECTRON_RENDERER_URL: '',
    },
  });
  page = await app.firstWindow();
});

test.afterAll(() => app.close());

test('starts signed out, with the sign-in explained', async () => {
  await expect(page.getByRole('heading', { name: 'Sign in as your organisation' })).toBeVisible();
  await expect(page.getByText('the app never sees your password')).toBeVisible();
});

test('the window has no Node and only the preload’s functions', async () => {
  const seen = await page.evaluate(() => ({
    require: typeof (globalThis as { require?: unknown }).require,
    process: typeof (globalThis as { process?: unknown }).process,
    owner: Object.keys(window.owner).sort(),
  }));
  expect(seen).toEqual({
    require: 'undefined',
    process: 'undefined',
    owner: ['answer', 'enrol', 'listRequests', 'login', 'receipts', 'status'],
  });
});

test('the window cannot reach the network or open windows', async () => {
  const csp = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content');
  expect(csp).toContain("connect-src 'none'");
  const blocked = await page.evaluate(() =>
    fetch('http://localhost:3000/api/health').then(
      () => 'reached',
      () => 'blocked',
    ),
  );
  expect(blocked).toBe('blocked');
  expect(await page.evaluate(() => window.open('https://example.org') === null)).toBe(true);
  expect(app.windows()).toHaveLength(1);
});

test('the main process answers status: configured, signed out', async () => {
  expect(await page.evaluate(() => window.owner.status())).toEqual({
    configError: null,
    signedIn: null,
    certificate: null,
  });
});
