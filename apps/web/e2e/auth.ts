import type { Page } from '@playwright/test';

/** A fictional signed-in analyst, as /api/auth/me returns it. */
export const ANA = {
  userId: 'user-ana',
  name: 'Ana Analyst',
  tenant: 'demo-economy',
  organisation: null,
  roles: ['analyst'],
};

export async function signedIn(page: Page) {
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: ANA }));
}
