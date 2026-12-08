import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './auth.ts';

// SPEC C6: the Alerts screen, and an alert opening a prefilled scenario. API stubbed.

const share = {
  p10: 0.4,
  p50: 0.4,
  p90: 0.4,
  unit: 'share',
  confidence: 0.5,
  basis: 'inferred',
  synthetic: true,
  source: { id: 'synthetic-news', name: 'Synthetic news items (eval)' },
  period: { start: '2026-07-01', end: '2026-07-01', fromSource: true },
  receivedAt: '2026-12-08T10:00:00.000Z',
};
const base = {
  confidence: '0.5',
  synthetic: true,
  stated: { share: null, capacity: null },
  item: {
    id: 'syn-04-quota',
    title: 'Gallium exports capped',
    url: null,
    published: '2026-06-10',
    source: { id: 'synthetic-news', name: 'Synthetic news items (eval)', licence: null },
  },
  extractedBy: {
    model: 'claude-sonnet-5-5',
    promptVersion: 'news@1',
    at: '2026-12-08T10:00:00.000Z',
  },
};
const alerts = [
  {
    ...base,
    id: '1',
    type: 'export_restriction',
    country: 'CN',
    product: 'gallium',
    effectiveFrom: '2026-07-01',
    stated: { share, capacity: null },
    quote:
      'From 1 July 2026, China will cap exports of gallium at 40% of the volume exported in 2025.',
    scenario: { origin: 'CN', remaining: '0.4', remainingFrom: 'stated' },
  },
  {
    ...base,
    id: '2',
    type: 'export_restriction',
    country: 'TW',
    product: 'gaas_wafer',
    effectiveFrom: null,
    quote: 'Taiwan has introduced export licensing for gallium arsenide wafers.',
    scenario: null,
  },
];

async function open(page: Page) {
  await signedIn(page);
  await page.route('**/api/alerts', (r) => r.fulfill({ json: { alerts } }));
  await page.goto('/#/alerts');
}

test('lists alerts with their quote, stated figure, and synthetic marking', async ({ page }) => {
  await open(page);
  const first = page.getByRole('article').filter({ hasText: 'Export restriction: China' });
  await expect(first.getByText('From 1 July 2026, China will cap')).toBeVisible();
  await expect(first.getByText('Synthetic: a test item')).toBeVisible();
  await expect(first.getByText('Share still allowed (stated)')).toBeVisible();
  const second = page.getByRole('article').filter({ hasText: 'Taiwan' });
  await expect(second.getByText(/No date in the item/)).toBeVisible();
  await expect(second.getByText(/Not modelled as a scenario yet/)).toBeVisible();
});

test('opens a scenario prefilled with the origin and the stated share', async ({ page }) => {
  await open(page);
  await page.getByRole('link', { name: 'Open as scenario' }).click();
  await expect(page).toHaveURL(/#\/scenario\?origin=CN&remaining=0\.4&from=stated/);
  await expect(page.getByRole('status')).toContainText('40% still arriving, as the item states');
  await expect(page.getByLabel('Supply stops from')).toHaveValue('CN');
  await expect(page.getByLabel('Still arriving')).toHaveValue('0.4');
});

test('has no WCAG 2.1 A/AA violations', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('article').first()).toBeVisible();
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
});

test('a value opens its evidence: source, period, received, basis, confidence, range', async ({
  page,
}) => {
  await open(page);
  const card = page.getByRole('figure').filter({ hasText: 'Share still allowed (stated)' });
  await card.getByRole('button', { name: 'Evidence' }).click();
  const panel = card.locator('dl');
  for (const term of ['Source', 'Period described', 'Received', 'Basis', 'Confidence', 'Range'])
    await expect(panel.getByText(term, { exact: true })).toBeVisible();
  await expect(panel).toContainText('Synthetic news items (eval)');
  await expect(panel).toContainText('P10 0.4 · P50 0.4 · P90 0.4 share');
});
