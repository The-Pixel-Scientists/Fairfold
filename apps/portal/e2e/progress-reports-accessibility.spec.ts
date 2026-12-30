// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the progress reports page, with reports in each standing,
// and for one report's own page, as it opens, when sent empty, and when older
// unsaved answers wait beside newer saved ones, at desktop width, at 320 px
// wide and at 200% zoom (ADR 0006), and at desktop width in the dark scheme,
// with the API stubbed.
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
  opensOn: '2027-06-16',
  writable: true,
  returnNotes: [],
  covers: { from: '2026-07-01', to: '2027-06-30' },
  ...change,
});

const definition = {
  sections: [
    {
      id: 's_report',
      title: 'Your progress report',
      fields: [
        {
          id: 'f_report',
          type: 'long_text',
          label: 'How is the work going?',
          hint: 'What you have done since the last report, and anything that has changed.',
          required: true,
          maxCharacters: 5000,
        },
      ],
    },
  ],
};

const reports = {
  [`GET /portal/applications/${APPLICATION_ID}/progress-reports`]: {
    status: 200,
    body: {
      reports: [
        report(1, {
          state: 'accepted',
          step: 'accepted',
          writable: false,
          submittedAt: '2026-11-01T09:00:00.000Z',
        }),
        report(2, { state: 'returned', step: 'overdue' }),
        report(3, { step: 'overdue' }),
        report(4, { dueOn: '2028-06-30', opensOn: '2028-06-16', writable: false }),
      ],
    },
  },
  [`GET /portal/applications/${APPLICATION_ID}/progress-reports/${report(3).id}`]: {
    status: 200,
    body: { ...report(3, { step: 'overdue' }), definition, answers: {}, savedAt: null },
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
    name: 'a progress report, ready to write',
    open: async (page: Page) => {
      await page.goto(`${path}/${report(3).id}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Year 3 report' })).toBeVisible();
    },
  },
  {
    name: 'a progress report, sent empty',
    open: async (page: Page) => {
      await page.goto(`${path}/${report(3).id}`);
      await page.getByRole('button', { name: /Send report/ }).click();
      await expect(page.getByRole('alert', { name: 'There is a problem' })).toBeVisible();
    },
  },
  {
    name: 'a progress report saved elsewhere since it was typed in here',
    open: async (page: Page) => {
      const own = `**/portal/applications/${APPLICATION_ID}/progress-reports/${report(3).id}`;
      await page.route(`${own}/draft`, (route) => route.abort());
      await page.goto(path);
      await page.getByRole('link', { name: /Year 3 report/ }).click();
      await page
        .getByRole('textbox', { name: /How is the work going/ })
        .fill('The roof is mended.');
      await expect(page.getByText(/^Not saved/)).toBeVisible();
      await page.getByRole('link', { name: 'Back to your progress reports' }).click();
      await page.getByRole('button', { name: 'Leave and lose changes' }).click();
      await page.route(own, (route) =>
        route.fulfill({
          json: {
            ...report(3, { step: 'overdue' }),
            definition,
            answers: { f_report: 'The roof and the windows are mended.' },
            savedAt: '2027-07-02T09:00:00.000Z',
          },
        }),
      );
      await page.getByRole('link', { name: /Year 3 report/ }).click();
      await expect(
        page.getByRole('heading', { name: 'You have unsaved answers from before' }),
      ).toBeVisible();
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
