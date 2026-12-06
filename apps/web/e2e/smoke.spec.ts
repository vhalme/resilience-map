import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './auth.ts';

// The API is stubbed with invented figures in the real response shapes.
const q = (p: number, month: string, unit = 'kg/month', basis = 'reported') => ({
  p10: p,
  p50: p,
  p90: p,
  unit,
  confidence: 0.95,
  basis,
  synthetic: false,
  source: { id: 'eurostat-comext', name: 'Eurostat Comext' },
  period: { start: `${month}-01`, end: `${month}-28`, fromSource: true },
  receivedAt: '2026-11-13T08:58:02.000Z',
});

const months = ['2026-07', '2026-08', '2026-09'];
const series = {
  market: 'EU',
  material: 'gallium',
  measure: 'volume',
  months: months.map((m, i) => ({
    month: m,
    covered: true,
    total: q(100 + i * 10, m),
    byOrigin: [
      { origin: 'CN', value: q(60, m), share: q(0.6, m, 'share', 'derived') },
      { origin: 'RU', value: q(40 + i * 10, m), share: q(0.4, m, 'share', 'derived') },
    ],
  })),
};

const detail = (month: string) => ({
  market: 'EU',
  material: 'gallium',
  month,
  measure: 'volume',
  total: q(120, month, 'kg/month', 'derived'),
  byOrigin: [
    { origin: 'CN', value: q(60, month), share: q(0.5, month, 'share', 'derived') },
    { origin: 'RU', value: q(60, month), share: q(0.5, month, 'share', 'derived') },
  ],
  top: { origin: 'CN', share: q(0.5, month, 'share', 'derived') },
  hhi: q(5000, month, 'HHI', 'derived'),
});

async function stub(page: Page) {
  await signedIn(page);
  await page.route('**/api/markets/*/gallium/imports/series**', (r) => r.fulfill({ json: series }));
  await page.route('**/api/markets/*/gallium/imports?**', (r) => {
    const month = new URL(r.request().url()).searchParams.get('month')!;
    return r.fulfill({ json: detail(month) });
  });
}

test.beforeEach(async ({ page }) => {
  await stub(page);
  await page.goto('/');
});

test('shows the latest month with its concentration and sources', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'European Union, Sep 2026' })).toBeVisible();
  await expect(page.getByText('5,000 of 10,000')).toBeVisible();
  await expect(
    page.getByText(/Source: Eurostat Comext, CN 8112 92 89, release of Nov 13, 2026/),
  ).toBeVisible();
});

test('moves between months with the arrow keys', async ({ page }) => {
  await page.getByRole('group', { name: /Monthly gallium imports/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('heading', { name: 'European Union, Aug 2026' })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(page.getByRole('heading', { name: 'European Union, Jul 2026' })).toBeVisible();
});

test('offers the chart data as a table', async ({ page }) => {
  await page.getByText('Show the data as a table').click();
  await expect(page.getByRole('rowheader', { name: 'Aug 2026' })).toBeVisible();
});

test('has no WCAG 2.1 A/AA violations', async ({ page }) => {
  await expect(page.getByText('5,000 of 10,000')).toBeVisible();
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
  await page.getByText('Show the data as a table').click();
  await page.getByRole('button', { name: 'Evidence' }).click();
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
});
