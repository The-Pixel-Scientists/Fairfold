// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the progress reports page, with reports in each standing and
// with a report sent empty, at desktop width, at 320 px wide and at 200% zoom
// (ADR 0006), and at desktop width in the dark scheme, with the API stubbed.
// In portal-production they run under the production Content Security
// Policy, which the test fixture holds every page to.

import type { Page } from '@playwright/test';

import { expect, test } from '../../../scripts/e2e/fixtures.ts';
import { APPLICATION_ID, sent, stubApply } from './apply-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './axe.ts';
import { stubMessages } from './messages-api.ts';

const path = `/northfield/applications/${APPLICATION_ID}/progress-reports`;

const report = (n: number, change: object = {}) => ({
  id: `00000000-0000-4000-8000-00000000090${String(n)}`,
  title: `Year ${String(n)} report`,
  dueOn: '2027-06-30',
  state: 'due',
  step: 'upcoming',
  submittedAt: null,
  ...change,
});

const reports = {
  [`GET /portal/applications/${APPLICATION_ID}/progress-reports`]: {
    status: 200,
    body: {
      reports: [
        report(1, { state: 'accepted', step: 'accepted', submittedAt: '2026-11-01T09:00:00.000Z' }),
        report(2, { state: 'returned', step: 'overdue' }),
        report(3, { step: 'overdue' }),
      ],
    },
  },
};

const states = [
  {
    name: 'progress reports in each standing',
    open: async (page: Page) => {
      await page.goto(path);
      await expect(page.getByText('Sent back to you')).toBeVisible();
    },
  },
  {
    name: 'progress reports, one sent empty',
    open: async (page: Page) => {
      await page.goto(path);
      await page.getByRole('button', { name: /Send report.*Year 3 report/ }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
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
    test.describe.configure({ mode: 'parallel', timeout: 90_000 });

    for (const state of states) {
      test(`@a11y ${state.name} has no axe violations`, async ({ page }) => {
        await stubApply(page, {
          applications: [sent({ id: APPLICATION_ID })],
          more: { ...stubMessages(APPLICATION_ID).handlers, ...reports },
        });
        await state.open(page);

        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
