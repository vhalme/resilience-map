import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './auth.ts';

// Invented figures in the real response shapes.
const q = (p: number, synthetic = false, basis = 'reported') => ({
  p10: p,
  p50: p,
  p90: p,
  unit: 'kg/month',
  confidence: synthetic ? 0.9 : 0.95,
  basis,
  synthetic,
  source: synthetic
    ? { id: 'synthetic-generator', name: 'Synthetic site layer (invented for the demo)' }
    : { id: 'eurostat-comext', name: 'Eurostat Comext' },
  period: { start: '2026-09-01', end: '2026-09-30', fromSource: true },
  receivedAt: '2026-11-13T08:58:02.000Z',
});

const node = (id: string, kind: 'market' | 'site', column: number, synthetic = false) => ({
  id,
  kind,
  country: id.includes(':RU:') ? 'RU' : 'DE',
  name: kind === 'site' ? 'Demo Wafer Works, plant A' : id,
  material: kind === 'market' ? 'gallium' : null,
  company: kind === 'site' ? 'Demo Wafer Works' : null,
  sector: kind === 'site' ? 'Semiconductors' : null,
  synthetic,
  column,
});

const network = {
  start: 'site:demo-ww-a',
  month: '2026-09',
  nodes: [
    node('market:RU:gallium', 'market', 0),
    node('market:DE:gallium', 'market', 1),
    node('site:demo-ww-a', 'site', 2, true),
  ],
  edges: [
    {
      id: 'market:RU:gallium->market:DE:gallium',
      from: 'market:RU:gallium',
      to: 'market:DE:gallium',
      material: 'gallium',
      kind: 'trade',
      synthetic: false,
      volume: q(575),
    },
    {
      id: 'market:DE:gallium->site:demo-ww-a',
      from: 'market:DE:gallium',
      to: 'site:demo-ww-a',
      material: 'gallium',
      kind: 'draw',
      synthetic: true,
      volume: q(731, true),
    },
  ],
  balances: [
    {
      market: 'market:DE:gallium',
      inflow: q(575, false, 'derived'),
      knownDraws: q(731, true, 'derived'),
      residual: { ...q(-156, true, 'derived'), p10: -156, p50: -156, p90: -156 },
      flag: 'draws_exceed_supply',
    },
  ],
};

async function stub(page: Page) {
  await signedIn(page);
  await page.route('**/api/network/start-nodes**', (r) =>
    r.fulfill({ json: { nodes: network.nodes.map(({ column: _c, ...n }) => n) } }),
  );
  await page.route('**/api/markets/DE/gallium/imports/series**', (r) =>
    r.fulfill({
      json: {
        market: 'DE',
        material: 'gallium',
        measure: 'volume',
        months: [{ month: '2026-09', covered: true, total: q(575), byOrigin: [] }],
      },
    }),
  );
  await page.route('**/api/network?**', (r) => r.fulfill({ json: network }));
  await page.route('**/api/evidence?**', (r) =>
    r.fulfill({
      json: {
        subject: 'x',
        field: 'volume',
        observations: [{ id: '1', value: q(575), requestId: null }],
      },
    }),
  );
}

test.beforeEach(async ({ page }) => {
  await stub(page);
  await page.goto('/#/network');
});

test('shows the network with synthetic sites marked', async ({ page }) => {
  await expect(
    page.getByRole('button', { name: /Demo Wafer Works, plant A.*Synthetic site/ }),
  ).toBeVisible();
  await expect(page.getByText('Synthetic: invented for the demo').first()).toBeVisible();
});

test('real inflow is not labelled synthetic when draws are', async ({ page }) => {
  await page
    .getByRole('button', { name: /^Germany · gallium/ })
    .first()
    .click();
  const inflow = page.getByRole('figure').filter({ hasText: 'Inflow this month' });
  await expect(inflow).toContainText('575 kg/month');
  await expect(inflow).not.toContainText('Synthetic');
  await expect(page.getByText(/Flagged: known sites drew more than came in/)).toBeVisible();
});

test('reaches a flow and its evidence from the keyboard', async ({ page }) => {
  await page
    .getByRole('button', { name: /^Germany · gallium/ })
    .first()
    .focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /: 575 kg$/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('table', { name: /Observations behind this flow/ })).toBeVisible();
});

test('has no WCAG 2.1 A/AA violations', async ({ page }) => {
  await expect(page.getByRole('button', { name: /plant A/ })).toBeVisible();
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
  await page
    .getByRole('button', { name: /^Germany · gallium/ })
    .first()
    .click();
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
});
