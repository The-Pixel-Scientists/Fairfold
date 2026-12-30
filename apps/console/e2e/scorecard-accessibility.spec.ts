// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the scorecards and the rating thresholds (ADRs 0126 and
// 0127), at desktop width, at 320 px wide and at 200% zoom (ADR 0006), and at
// desktop width in the dark scheme, with the API's answers stubbed. In
// console-production they run under the production content security policy.

import { shippedRules } from '@pixel-scientists/grants/contracts';
import type { Scorecard } from '@pixel-scientists/grants/contracts';
import type { Page } from '@playwright/test';

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import { consoleSession, stubApi } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROGRAMME = uuid(2);

const row = (id: string | null, title: string): Scorecard['all'] => ({
  id,
  title,
  live: 12,
  awardedMinor: 12_000_000,
  paidMinor: 5_000_000,
  rating: 'red',
  counts: { red: 2, amber: 1, green: 8, none: 1 },
  measures: [
    {
      measure: 'on_track',
      rating: 'amber',
      value: 73,
      words: '8 of 11 grants',
      before: { value: 90, when: '3 months ago' },
    },
    {
      measure: 'reports_on_time',
      rating: 'red',
      value: 50,
      words: '3 of 6 reports',
      before: { value: 100, when: 'The year before' },
    },
    {
      measure: 'payments_on_time',
      rating: 'green',
      value: 100,
      words: '4 of 4 payments',
      before: null,
    },
    { measure: 'spending', rating: null, value: null, words: 'None reported yet', before: null },
  ],
  checks: [
    { check: 'reports', checked: 6, amber: 1, red: 2 },
    { check: 'payments', checked: 40, amber: 1, red: 0 },
    { check: 'conditions', checked: 4, amber: 0, red: 0 },
    { check: 'end_date', checked: 5, amber: 1, red: 0 },
    { check: 'spending', checked: 0, amber: 0, red: 0 },
    { check: 'risks', checked: 3, amber: 0, red: 1 },
  ],
});

const programme = row(PROGRAMME, 'Community Fund');

const scorecard: Scorecard = {
  today: '2026-12-29',
  currency: 'GBP',
  missingRates: [],
  all: row(null, 'Every programme'),
  programmes: [programme, row(uuid(3), 'Shoreline Fellowships')],
  months: [
    { day: '2026-10-31', red: 0, amber: 1, green: 9, none: 1 },
    { day: '2026-11-30', red: 1, amber: 3, green: 7, none: 1 },
    { day: '2026-12-29', red: 2, amber: 1, green: 8, none: 1 },
  ],
};

const register = {
  currency: 'GBP',
  missingRates: [],
  totals: {
    grants: 1,
    live: 1,
    awardedMinor: 1_000_000,
    paidMinor: 0,
    remainingMinor: 1_000_000,
    dueSoonMinor: 0,
    reportsLate: 1,
  },
  grants: [
    {
      id: uuid(1),
      organisation: { id: uuid(4), name: 'Riverside Lunch Club' },
      programme: { id: PROGRAMME, title: 'Community Fund' },
      round: { id: uuid(5), title: 'Autumn 2026' },
      status: 'live',
      currency: 'GBP',
      awardMinor: 1_000_000,
      paidMinor: 0,
      remainingMinor: 1_000_000,
      nextPayment: null,
      nextReport: null,
      reportsLate: 1,
      officer: null,
      decidedAt: '2026-01-20T10:00:00.000Z',
      rating: { rating: 'red', reasons: ['1 report is 45 days late'], byHand: false },
      custom: {},
    },
  ],
  page: 1,
  pages: 1,
  programmes: [{ id: PROGRAMME, title: 'Community Fund' }],
  fields: [],
};

const permissions = ['grants.applications.read', 'grants.programmes.manage'];

async function open(
  page: Page,
  path: string,
  heading: string | RegExp,
  answer: Scorecard = scorecard,
) {
  await stubApi(page, {
    'GET /auth/session': { status: 200, body: consoleSession({ permissions }) },
    'GET /console/scorecard': { status: 200, body: answer },
    'GET /console/rating-rules': { status: 200, body: { ...shippedRules, updatedAt: null } },
    'GET /console/grants': { status: 200, body: register },
  });
  await page.goto(`/northfield${path}`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
}

const states = [
  { name: 'the scorecard', open: (page: Page) => open(page, '/scorecard', 'Scorecard') },
  {
    name: "a programme's scorecard",
    open: (page: Page) =>
      open(page, `/programmes/${PROGRAMME}/scorecard`, /scorecard$/, {
        ...scorecard,
        programmes: [programme],
      }),
  },
  {
    name: 'the grants behind a figure',
    open: (page: Page) => open(page, '/grants?status=live&check=reports', 'Grants'),
  },
  {
    name: 'the thresholds with a problem',
    open: async (page: Page) => {
      await open(page, '/rating-rules', 'Rating thresholds');
      await page.getByLabel(/Red from.*Reports/).fill('1');
      await page.getByRole('button', { name: 'Save the thresholds' }).click();
      await expect(page.getByRole('alert')).toContainText('There is a problem');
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
