import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './auth.ts';

// SPEC C4: asking the owners, and what the analyst sees: a total or a suppression, never
// an answer. API stubbed.

const signed = (id: string, question: string, kMin = '3') => ({
  type: 'request',
  v: '1',
  request_id: id,
  question,
  field: 'stock',
  unit: 'kg',
  scale: '1000',
  max_value: '100000',
  k_min: kMin,
  legal_basis: 'voluntary',
  target_group: 'group:DE:gaas_wafer',
  issued_at: '2026-12-01T09:00:00.000Z',
  deadline: '2026-12-05T09:00:00.000Z',
  issuer: { organisation: 'Demo economy ministry (synthetic)', kid: 'kid' },
  aggregators: { A: { hpke_pub: 'a', hpke_kid: 'a' }, B: { hpke_pub: 'b', hpke_kid: 'b' } },
  signature: 'sig',
});
const total = {
  p10: 1017.3,
  p50: 1017.3,
  p90: 1017.3,
  unit: 'kg',
  confidence: 0.9,
  basis: 'reported',
  synthetic: true,
  source: { id: 'owners:request', name: 'Owners’ confidential total (synthetic)' },
  period: { start: '2026-12-05', end: '2026-12-05', fromSource: true },
  receivedAt: '2026-12-05T09:05:00.000Z',
};
const list = {
  requests: [
    {
      request: signed('11111111-1111-4111-8111-111111111111', 'GaAs wafers in stock, all answer'),
      invited: '3',
      created_by: 'user-ana',
      created_at: '2026-12-01T09:00:00.000Z',
      aggregate: {
        status: 'ok',
        value: total,
        exact: '1017.3',
        count: '3',
        reason: null,
        combined_at: '2026-12-05T09:05:00.000Z',
      },
    },
    {
      request: signed('22222222-2222-4222-8222-222222222222', 'GaAs wafers in stock, one answers'),
      invited: '3',
      created_by: 'user-ana',
      created_at: '2026-12-01T09:00:00.000Z',
      aggregate: {
        status: 'suppressed',
        value: null,
        exact: null,
        count: '1',
        reason: 'fewer than k = 3 answered',
        combined_at: '2026-12-05T09:05:00.000Z',
      },
    },
  ],
};

async function open(page: Page) {
  await signedIn(page);
  await page.route('**/api/requests', (r) =>
    r.request().method() === 'GET'
      ? r.fulfill({ json: list })
      : r.fulfill({ status: 201, json: { invited: '3' } }),
  );
  await page.goto('/#/requests');
}

test('shows a released total with its provenance, and a suppression without a figure', async ({
  page,
}) => {
  await open(page);
  const released = page.getByRole('article').filter({ hasText: 'all answer' });
  await expect(released.getByText('Released: the total of 3 answers')).toBeVisible();
  await expect(released.getByText('1,017.3 kg')).toBeVisible();
  const suppressed = page.getByRole('article').filter({ hasText: 'one answers' });
  await expect(suppressed.getByText(/Suppressed/)).toBeVisible();
  await expect(suppressed.getByText(/1 answered, fewer than k = 3 answered/)).toBeVisible();
  await expect(suppressed.getByRole('figure')).toHaveCount(0);
});

test('signs and sends a request with the CSRF header and the chosen group and k', async ({
  page,
}) => {
  await open(page);
  await page.getByLabel('Who is asked').selectOption('group:DE:gaas_wafer');
  await page.getByLabel(/Release only if at least/).fill('3');
  const posted = page.waitForRequest((r) => r.method() === 'POST');
  await page.getByRole('button', { name: 'Sign and send' }).click();
  const req = await posted;
  expect(req.headers()['x-resmap-csrf']).toBe('1');
  expect(req.postDataJSON()).toMatchObject({
    target_group: 'group:DE:gaas_wafer',
    k_min: '3',
    field: 'stock',
    legal_basis: 'voluntary',
  });
  await expect(page.getByText('Signed and sent to 3 organisations in the group.')).toBeVisible();
});

test('has no WCAG 2.1 A/AA violations', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('article').first()).toBeVisible();
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  expect((await new AxeBuilder({ page }).withTags(tags).analyze()).violations).toEqual([]);
});
