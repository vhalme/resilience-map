import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  _electron as electron,
  chromium,
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

// SPEC C8 acceptance, the whole loop on the Compose stack (`pnpm e2e:stack`, which starts
// it with compose.e2e.yaml): an analyst asks; the owner client answers as Demo Radar
// Systems; synthetic owners answer as the other invited companies; after the deadline both
// aggregators post their sums and the API releases the total, or suppresses it below k.

test.skip(!process.env.STACK, 'run through `pnpm e2e:stack`');
test.setTimeout(5 * 60_000);

const WEB = 'http://localhost:8088';
const API = 'http://localhost:3100';
const LEAD_MS = 90_000;
const run = randomUUID().slice(0, 8);

interface Aggregate {
  status: string;
  exact: string | null;
  count: string | null;
}

async function analystSession(): Promise<{ api: APIRequestContext; close: () => Promise<void> }> {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${WEB}/#/`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.locator('#username').fill('ana');
  await page.locator('#password').fill('ana-local');
  await page.locator('#kc-login').click();
  await page.waitForURL(`${WEB}/**`);
  return { api: page.request, close: () => browser.close() };
}

async function createRequest(api: APIRequestContext, question: string, deadline: Date) {
  const res = await api.post(`${WEB}/api/requests`, {
    headers: { 'x-resmap-csrf': '1' },
    data: {
      question,
      field: 'stock',
      unit: 'kg',
      scale: '10',
      max_value: '100000',
      k_min: '3',
      legal_basis: 'voluntary',
      target_group: 'group:DE:gaas_wafer',
      deadline: deadline.toISOString(),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { request: { request_id: string } }).request.request_id;
}

async function aggregateOf(api: APIRequestContext, id: string, until: number): Promise<Aggregate> {
  for (;;) {
    const res = await api.get(`${WEB}/api/requests/${id}`);
    const body = (await res.json()) as { aggregate: Aggregate | null };
    if (body.aggregate) return body.aggregate;
    if (Date.now() > until) throw new Error(`no combination for ${id}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

test('an analyst asks, owners answer, the total is released or suppressed', async () => {
  const analyst = await analystSession();
  const deadline = new Date(Date.now() + LEAD_MS);
  const full = await createRequest(
    analyst.api,
    `GaAs wafers in stock (test ${run}, all answer)`,
    deadline,
  );
  const few = await createRequest(
    analyst.api,
    `GaAs wafers in stock (test ${run}, one answers)`,
    deadline,
  );
  // Aggregators poll every 2 seconds here: let them take both requests
  await new Promise((r) => setTimeout(r, 5000));

  // The owner client, as Demo Radar Systems
  const app = await electron.launch({
    args: [new URL('../out/main/index.js', import.meta.url).pathname],
    env: {
      ...process.env,
      API_URL: API,
      RESMAP_OWNER_DATA_DIR: await mkdtemp(join(tmpdir(), 'owner-stack-')),
      RESMAP_OWNER_BROWSER: 'print',
      ELECTRON_RENDERER_URL: '',
    },
  });
  let page: Page | undefined;
  try {
    page = await app.firstWindow();
    const signInUrl = new Promise<string>((resolve) =>
      app.process().stdout!.on('data', (chunk: Buffer) => {
        const m = /OPEN_BROWSER (\S+)/.exec(chunk.toString());
        if (m) resolve(m[1]!);
      }),
    );
    await page.getByRole('button', { name: 'Sign in' }).click();
    const browser = await chromium.launch();
    const tab = await browser.newPage();
    await tab.goto(await signInUrl);
    await tab.locator('#username').fill('radar');
    await tab.locator('#password').fill('radar-local');
    await tab.locator('#kc-login').click();
    await expect(tab.getByText('Signed in.')).toBeVisible();
    await browser.close();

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
    await page.getByLabel('Enrolment code').fill(/([A-Z2-7]{4}(?:-[A-Z2-7]{4}){7})/.exec(out)![1]!);
    await page.getByRole('button', { name: 'Enrol' }).click();

    for (const [label, value] of [
      ['all answer', '412.5'],
      ['one answers', '10'],
    ] as const) {
      const item = page.getByRole('listitem').filter({ hasText: `test ${run}, ${label}` });
      await item.getByLabel(/Your answer|New answer/).fill(value);
      await item.getByRole('button', { name: 'Send answer' }).click();
      await expect(item.getByText('Sent. Both aggregators confirmed receipt.')).toBeVisible();
    }
  } catch (err) {
    // The owner client's window, for the diagnosis: the error context shows another page
    if (page) {
      await page.screenshot({ path: test.info().outputPath('owner-client.png') }).catch(() => {});
      const text = await page
        .locator('body')
        .innerText()
        .catch((e: unknown) => String(e));
      await writeFile(test.info().outputPath('owner-client.txt'), text);
    }
    throw err;
  } finally {
    await app.close();
  }

  // The synthetic owners answer the first request only
  let gen: string;
  try {
    gen = execFileSync(
      'pnpm',
      // this package's own script: Playwright runs from apps/owner-client
      ['-s', 'synthetic', '--request', full, '--except', 'company:demo-radar-systems'],
      { encoding: 'utf8', env: { ...process.env, API_URL: API } },
    );
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    throw new Error(`synthetic owners failed:\n${e.stdout ?? ''}\n${e.stderr ?? ''}`, {
      cause: err,
    });
  }
  const result = JSON.parse(/RESULT (.*)/.exec(gen)![1]!) as {
    answered: { organisation: string; value: string }[];
    problems: string[];
  };
  expect(result.problems).toEqual([]);
  expect(result.answered.map((a) => a.organisation).sort()).toEqual([
    'company:demo-telecom-devices',
    'company:demo-wafer-works',
  ]);

  // After the deadline: both aggregators post, the API combines
  const until = deadline.getTime() + 90_000;
  const total = await aggregateOf(analyst.api, full, until);
  const expected = [412.5, ...result.answered.map((a) => Number(a.value))].reduce((a, b) => a + b);
  expect(total.status).toBe('ok');
  expect(total.count).toBe('3');
  expect(Number(total.exact)).toBeCloseTo(expected, 1);

  const suppressed = await aggregateOf(analyst.api, few, until);
  expect(suppressed).toMatchObject({ status: 'suppressed', count: '1', exact: null });
  await analyst.close();
});
