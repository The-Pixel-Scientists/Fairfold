// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the Commitments page and the Progress reports page (the
// overdue ladder), at desktop width, at 320 px wide and at 200% zoom
// (ADR 0006), and at desktop width in the dark scheme, with the API's
// answers stubbed. In console-production they run under the production
// content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { stubSignedIn } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

/** Each page loads its code when it is first opened, which a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const month = (name: string, liabilityMinor: number, contingentMinor: number) => ({
  month: name,
  liabilityMinor,
  contingentMinor,
  payments: liabilityMinor + contingentMinor > 0 ? 1 : 0,
  paidMinor: 0,
});

const entry = (n: number, step: string, daysLate: number, state = 'due') => ({
  id: uuid(100 + n),
  submissionId: uuid(200 + n),
  organisation: { id: uuid(300 + n), name: 'Larkspur Community Hall' },
  title: `Year ${String(n)} report`,
  dueOn: '2027-01-31',
  covers: { from: '2026-08-01', to: '2027-01-31' },
  state,
  step,
  daysLate,
  reminders: n === 1 ? 2 : 0,
  remindedAt: n === 1 ? '2027-03-01T10:00:00.000Z' : null,
});

const states = [
  {
    name: 'the commitment schedule',
    open: async (page: Page) => {
      await stubSignedIn(
        page,
        {},
        {
          'GET /console/commitments': {
            status: 200,
            body: {
              currency: 'GBP',
              missingRates: [],
              months: [month('2027-04', 600_000, 0), month('2027-05', 0, 400_000)],
              later: { liabilityMinor: 100_000, contingentMinor: 0, payments: 1 },
              thisMonth: '2027-04',
              carriedForward: {
                yearEnd: '2028-03-31',
                liabilityMinor: 100_000,
                contingentMinor: 0,
                payments: 1,
              },
            },
          },
          'GET /console/programmes': { status: 200, body: { programmes: [] } },
        },
      );
      await page.goto('/northfield/commitments');
      await expect(page.getByRole('table', { name: 'Commitments by month' })).toBeVisible();
    },
  },
  {
    name: 'the overdue ladder of progress reports',
    open: async (page: Page) => {
      await stubSignedIn(
        page,
        {},
        {
          'GET /console/progress-reports': {
            status: 200,
            body: {
              reports: [
                entry(1, 'escalate', 40),
                entry(2, 'overdue', 5),
                entry(3, 'due_soon', -3),
                entry(4, 'to_review', -10, 'submitted'),
              ],
              counts: {
                escalate: 1,
                overdue: 1,
                due_soon: 1,
                to_review: 1,
                upcoming: 0,
                accepted: 0,
              },
            },
          },
        },
      );
      await page.goto('/northfield/progress-reports');
      await expect(page.getByRole('table', { name: 'Progress reports to chase' })).toBeVisible();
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
      test(`@a11y ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
