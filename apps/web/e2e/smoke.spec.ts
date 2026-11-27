import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const demo = {
  label: 'Gallium flow, China to Germany (demo)',
  subject: { kind: 'edge', id: 'demo:CN.gallium->DE.gallium' },
  value: {
    p10: 13,
    p50: 15.5,
    p90: 18,
    unit: 't/month',
    confidence: 0.5,
    basis: 'inferred',
    synthetic: true,
    source: { id: 'fixture-generator', name: 'Fixture generator (synthetic)' },
    period: { start: '2026-11-01', end: '2026-11-30', fromSource: true },
    receivedAt: '2026-11-20T08:00:00.000Z',
  },
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/demo/value', (route) => route.fulfill({ json: demo }));
  await page.goto('/');
});

test('shows the value with its range, confidence and synthetic label', async ({ page }) => {
  await expect(page.getByText('15.5 t/month')).toBeVisible();
  await expect(page.getByText('range 13–18')).toBeVisible();
  await expect(page.getByText('confidence 0.50 · inferred')).toBeVisible();
  await expect(page.getByText(/Synthetic: invented for the demo/)).toBeVisible();
});

test('opens the evidence panel from the keyboard', async ({ page }) => {
  const button = page.getByRole('button', { name: 'Evidence' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Period described')).toBeVisible();
  await expect(page.getByRole('definition').filter({ hasText: 'Nov 20, 2026' })).toBeVisible();
});

test('refuses a value without valid provenance', async ({ page }) => {
  await page.route('**/api/demo/value', (route) =>
    route.fulfill({ json: { ...demo, value: { p50: 15.5 } } }),
  );
  await page.reload();
  await expect(page.getByRole('alert')).toHaveText(/without valid provenance/);
});

test('has no WCAG 2.1 A/AA violations, closed and open', async ({ page }) => {
  await expect(page.getByText('15.5 t/month')).toBeVisible();
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  const closed = await new AxeBuilder({ page }).withTags(tags).analyze();
  expect(closed.violations).toEqual([]);
  await page.getByRole('button', { name: 'Evidence' }).click();
  const open = await new AxeBuilder({ page }).withTags(tags).analyze();
  expect(open.violations).toEqual([]);
});
