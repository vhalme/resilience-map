import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, chromium, expect, test } from '@playwright/test';

// Against the running stack (`OWNER_LIVE=1`, with .env loaded): real Keycloak login through
// the loopback listener, a real code from B's operator CLI, real enrolment at B
// (SPEC C8, ADR 0022 decisions 2-3). Skipped unless asked for.

test.skip(!process.env.OWNER_LIVE, 'needs the Compose stack and OWNER_LIVE=1');

test('signs in, enrols with a code from B, and answers a request through A and B', async () => {
  const app = await electron.launch({
    args: [new URL('../out/main/index.js', import.meta.url).pathname],
    env: {
      ...process.env,
      RESMAP_OWNER_DATA_DIR: await mkdtemp(join(tmpdir(), 'owner-live-')),
      RESMAP_OWNER_BROWSER: 'print',
      ELECTRON_RENDERER_URL: '',
    },
  });
  try {
    const page = await app.firstWindow();
    const signInUrl = new Promise<string>((resolve) =>
      app.process().stdout!.on('data', (chunk: Buffer) => {
        const m = /OPEN_BROWSER (\S+)/.exec(chunk.toString());
        if (m) resolve(m[1]!);
      }),
    );
    await page.getByRole('button', { name: 'Sign in' }).click();

    // The "system browser": log in at Keycloak; it redirects to the app's loopback listener
    const browser = await chromium.launch();
    const tab = await browser.newPage();
    await tab.goto(await signInUrl);
    await tab.locator('#username').fill('radar');
    await tab.locator('#password').fill('radar-local');
    await tab.locator('#kc-login').click();
    await expect(tab.getByText('Signed in. You can close this window')).toBeVisible();
    await browser.close();

    await expect(page.getByText('company:demo-radar-systems')).toBeVisible();

    // B's operator issues a code (printed once), the person types it in
    const out = execFileSync(
      'pnpm',
      [
        '-s',
        '--filter',
        '@resmap/aggregator',
        'codes',
        'issue',
        'company:demo-radar-systems',
        '--days',
        '1',
      ],
      { encoding: 'utf8' },
    );
    const code = /([A-Z2-7]{4}(?:-[A-Z2-7]{4}){7})/.exec(out)![1]!;
    await page.getByLabel('Enrolment code').fill(code.toLowerCase());
    await page.getByRole('button', { name: 'Enrol' }).click();
    await expect(
      page.getByText(/Certified by the statistical office \(aggregator B\) until/),
    ).toBeVisible();

    // The inbox: the request inviting Demo Radar Systems, checked against the pinned keys
    const request = page.getByRole('listitem').filter({ hasText: 'Legal basis' }).first();
    await expect(request.getByText('What will be published')).toBeVisible();
    await expect(request.getByText(/^Refused/)).toHaveCount(0);
    await request.getByLabel(/Your answer|New answer/).fill('412.5');
    await request.getByRole('button', { name: 'Send answer' }).click();
    await expect(request.getByText('Sent. Both aggregators confirmed receipt.')).toBeVisible();
    await expect(request.getByText(/Aggregator A: /)).toBeVisible();
    await expect(request.getByText(/Aggregator B: /)).toBeVisible();
  } finally {
    await app.close();
  }
});
