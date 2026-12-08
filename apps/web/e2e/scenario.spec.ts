import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './auth.ts';

// A tiny invented scenario in the real response shape: 4 weeks, one market, two buyers.
const ID = '11111111-2222-4333-8444-555555555555';
const q = (p: number, unit = 'kg/week', synthetic = false) => ({
  p10: p,
  p50: p,
  p90: p,
  unit,
  confidence: 0.9,
  basis: 'inferred',
  synthetic,
  source: { id: 'rule:scenario-engine@1', name: 'Scenario engine (v1)' },
  period: { start: '2026-11-27', end: '2026-12-03', fromSource: true },
  receivedAt: '2026-11-27T00:00:00.000Z',
});
const weeks = (short: number[]) =>
  short.map((s, week) => ({
    week,
    received: q(60 - s, 'kg/week', true),
    used: q(60 - s, 'kg/week', true),
    short: q(s, 'kg/week', true),
    stock: q(0, 'kg', true),
  }));

const scenario = {
  id: ID,
  asOf: '2026-11-27T00:00:00.000Z',
  engineVersion: 'scenario-engine@1',
  start: '2026-11-27',
  baselineMonths: ['2025-10', '2026-09'],
  assumptions: {
    country: 'DE',
    material: 'gallium',
    shock: { origin: 'CN', remaining: 0, fromWeek: 0, weeks: null },
    rule: 'pro_rata',
    horizon: 4,
    stockWeeks: {},
    reexports: 'adjust',
    substitutes: true,
    qualificationWeeks: {},
  },
  inflows: [
    {
      id: 'cn',
      origin: 'CN',
      market: 'market:DE:gallium',
      weekly: q(100),
      shocked: true,
      originShare: { ...q(1, 'share'), basis: 'reported' },
      shareMethod: 'direct',
    },
    {
      id: 'sk',
      origin: 'SK',
      market: 'market:DE:gallium',
      weekly: q(80),
      shocked: true,
      originShare: q(0.3, 'share'),
      shareMethod: 'traced',
    },
  ],
  markets: [
    {
      id: 'market:DE:gallium',
      material: 'gallium',
      weeks: [0, 1, 2, 3].map((week) => ({
        week,
        supply: q(56),
        demand: q(180),
        substituteUsed: q(week > 1 ? 20 : 0),
      })),
    },
  ],
  sites: [
    {
      id: 'site:a',
      name: 'Demo Wafer Works, plant A',
      kind: 'site',
      market: 'market:DE:gallium',
      sector: 'Semiconductors',
      priority: false,
      synthetic: true,
      demand: q(60, 'kg/week', true),
      timeToSurvive: q(1, 'weeks', true),
      timeToRecover: q(4, 'weeks', true),
      qualifiedFromWeek: 2,
      // A consented count from the corporate platform stand-in (SPEC C2a)
      initialStock: {
        kind: 'reported',
        stock: {
          ...q(60, 'kg', true),
          p10: 53,
          p90: 67,
          basis: 'reported',
          confidence: 0.8,
          source: {
            id: 'company:demo-wafer-works@platform',
            name: 'Demo Wafer Works, via the supply-chain platform (synthetic stand-in)',
          },
          period: { start: '2026-11-23', end: '2026-11-23', fromSource: true },
        },
        rule: 'stock/site@1',
        reading: {
          observationId: '1',
          asOf: '2026-11-23',
          ageWeeks: 0.6,
          consentRef: 'consent-pc17-2026-01',
          used: true,
        },
        note: null,
      },
      weeks: weeks([0, 20, 10, 10]),
    },
  ],
  substitutes: [
    {
      id: 'substitute:market:JP:gallium',
      countries: ['JP'],
      spareYearly: q(7000, 'kg/year'),
      share: q(0.5, 'share'),
      shareMethod: 'existing_customers',
      startWeek: 2,
      rampWeeks: 2,
      idle: false,
      weeks: [0, 1, 2, 3].map((week) => ({ week, available: q(week > 1 ? 20 : 0) })),
    },
  ],
  gaps: [
    {
      material: 'gallium',
      weeks: [0, 1, 2, 3].map((week) => ({
        week,
        short: q([0, 20, 10, 10][week]!, 'kg/week', true),
      })),
      weeksWithout: [0, 1, 2, 3].map((week) => ({
        week,
        short: q([0, 20, 20, 20][week]!, 'kg/week', true),
      })),
    },
  ],
};

async function stub(page: Page) {
  await signedIn(page);
  await page.route('**/api/scenarios', (r) => r.fulfill({ status: 201, json: scenario }));
  await page.route(`**/api/scenarios/${ID}`, (r) => r.fulfill({ json: scenario }));
}

test('runs a scenario, gives it an address, and follows the timeline', async ({ page }) => {
  await stub(page);
  await page.goto('/#/scenario');
  const posted = page.waitForRequest((r) => r.method() === 'POST');
  await page.getByRole('button', { name: 'Run scenario' }).click();
  // The session cookie alone may not change state: the CSRF header must come too (ADR 0016).
  expect((await posted).headers()['x-resmap-csrf']).toBe('1');
  await expect(page).toHaveURL(new RegExp(`#/scenario/${ID}$`));
  await expect(page.getByText('Slovakia 80 kg/wk · loses 30% (traced to China)')).toBeVisible();
  await expect(page.getByText('China 100 kg/wk · stopped')).toBeVisible();
  await page.getByLabel(/^Week/).fill('1');
  await expect(page.getByText('short 20 kg/wk of 60 kg/wk')).toBeVisible();
  await expect(
    page.getByText(/Short from week 1; not recovered within 4 weeks; on reported stock/),
  ).toBeVisible();
  // Ranges are labelled as what they are: stock bounds, not probabilities (SPEC C2)
  await expect(
    page.getByText(/Range: low and high stock runs \(bounds,\s*not P10–P90\)/),
  ).toBeVisible();
});

test('says where each site’s starting stock comes from (SPEC C2a)', async ({ page }) => {
  await stub(page);
  await page.goto(`/#/scenario/${ID}`);
  await expect(page.getByText('Reported stock:')).toBeVisible();
  await expect(
    page.getByText(
      /60 kg \(53–67\), counted 23 Nov, 0\.6 weeks before the run · consent consent-pc17-2026-01/,
    ),
  ).toBeVisible();
  await page.getByText('Assumptions and limits of this run').click();
  await expect(page.getByText(/Reported in this run: Demo Wafer Works, plant A\./)).toBeVisible();
});

test('reopens a stored run from its address', async ({ page }) => {
  await stub(page);
  await page.goto(`/#/scenario/${ID}`);
  await expect(page.getByText(/Run 11111111/)).toBeVisible();
});

test('has no WCAG 2.1 A/AA violations', async ({ page }) => {
  await stub(page);
  await page.goto(`/#/scenario/${ID}`);
  await expect(page.getByText(/Run 11111111/)).toBeVisible();
  await page.getByText('Assumptions and limits of this run').click();
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
});
