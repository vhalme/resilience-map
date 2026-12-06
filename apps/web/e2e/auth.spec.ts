import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ANA, signedIn } from './auth.ts';

// Sign-in and sign-out in the web app (SPEC C5, ADR 0016). The API is stubbed.

test('offers sign-in when nobody is signed in, and returns to the same screen', async ({
  page,
}) => {
  await page.route('**/api/auth/me', (r) =>
    r.fulfill({ status: 401, json: { error: 'login required' } }),
  );
  await page.goto('/#/scenario');
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
  const link = page.getByRole('link', { name: 'Sign in' });
  await expect(link).toHaveAttribute(
    'href',
    `/api/auth/login?returnTo=${encodeURIComponent('/#/scenario')}`,
  );
  // No screen is shown and no data is requested before sign-in.
  await expect(page.getByRole('button', { name: 'Run scenario' })).toHaveCount(0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});

test('shows who is signed in and for which body', async ({ page }) => {
  await signedIn(page);
  await page.route('**/api/markets/**', (r) => r.fulfill({ status: 503, json: {} }));
  await page.goto('/');
  await expect(page.getByText(`${ANA.name} · ${ANA.tenant}`)).toBeVisible();
});

test('a session that ends mid-use falls back to sign-in', async ({ page }) => {
  await signedIn(page);
  await page.route('**/api/markets/**', (r) =>
    r.fulfill({ status: 401, json: { error: 'login required' } }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
});

test('sign-out ends the server session, then goes to the identity provider', async ({ page }) => {
  await signedIn(page);
  await page.route('**/api/markets/**', (r) => r.fulfill({ status: 503, json: {} }));
  await page.route('**/api/auth/logout', (r) =>
    r.fulfill({ json: { logoutUrl: 'http://localhost:5181/#/signed-out-stub' } }),
  );
  await page.goto('/');
  const posted = page.waitForRequest('**/api/auth/logout');
  await page.getByRole('button', { name: 'Sign out' }).click();
  const req = await posted;
  expect(req.method()).toBe('POST');
  expect(req.headers()['x-resmap-csrf']).toBe('1');
  await expect(page).toHaveURL(/signed-out-stub/);
});
