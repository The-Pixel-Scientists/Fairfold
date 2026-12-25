// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The pages about someone's own data (#398, ADR 0070): axe checks at desktop
// width, at 320 px wide, at 200% zoom (ADR 0006) and in the dark scheme, with
// the API's answers stubbed. In portal-production they run under the
// production content security policy.

import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { applicantSession, stubApi } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (body: unknown) => ({ status: 200, body });

const request = {
  id: uuid(1),
  kind: 'access',
  receivedOn: '2026-12-16',
  summary: 'What the assessors wrote about my last application.',
  identityCheck: 'verified',
  clock: { state: 'running', dueOn: '2027-01-18' },
  clockEvents: [],
  messages: [
    {
      id: uuid(2),
      side: 'staff',
      body: 'Only the latest one, or last year’s as well?',
      sentAt: '2026-12-17T10:00:00.000Z',
    },
    { id: uuid(3), side: 'person', body: 'The latest.', sentAt: '2026-12-18T10:00:00.000Z' },
  ],
  files: [
    {
      id: uuid(5),
      name: 'What we hold about you, checked on 21 December 2026.docx',
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: 240_000,
      uploadedAt: '2026-12-21T10:00:00.000Z',
      openedAt: null,
      until: '2027-03-20',
    },
  ],
};
const late = {
  ...request,
  id: uuid(4),
  files: [],
  clock: { state: 'overdue', dueOn: '2026-12-01' },
};
const listed = ({ id, kind, receivedOn, clock }: typeof request) => ({
  id,
  kind,
  receivedOn,
  clock,
});

const stub = (page: Page, takesRequests = true) =>
  stubApi(page, {
    'GET /auth/session': ok({
      ...applicantSession(),
      modules: ['privacy'],
      permissions: ['privacy.requests.send'],
    }),
    'GET /portal/rights-requests': ok({
      setting: { takesRequests, staffCheck: true, introduction: '' },
      requests: [listed(request), listed(late)],
    }),
    [`GET /portal/rights-requests/${request.id}`]: ok(request),
    [`GET /portal/rights-requests/${late.id}`]: ok(late),
  });

const at =
  (path: string, heading: string, takesRequests = true) =>
  async (page: Page) => {
    await stub(page, takesRequests);
    await page.goto(`/northfield/your-data${path}`);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText(/^Loading/)).toHaveCount(0);
  };

const states = [
  { name: 'the form and the list', open: at('', 'Your data and your rights') },
  { name: 'the page with requests off', open: at('', 'Your data and your rights', false) },
  { name: 'a request just sent', open: at(`/${request.id}?sent=yes`, 'A copy of your data') },
  { name: 'a late request', open: at(`/${late.id}`, 'A copy of your data') },
  {
    name: 'the withdraw dialog',
    open: async (page: Page) => {
      await at(`/${request.id}`, 'A copy of your data')(page);
      await page.getByRole('button', { name: 'Withdraw this request' }).click();
      await expect(page.getByRole('dialog', { name: 'Withdraw this request?' })).toBeVisible();
    },
  },
];

for (const variant of variants) {
  test.describe(`at ${variant.name}`, () => {
    test.use({
      viewport: variant.viewport,
      deviceScaleFactor: variant.deviceScaleFactor,
      colorScheme: variant.scheme,
    });

    for (const state of states) {
      test(`@a11y your data: ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
