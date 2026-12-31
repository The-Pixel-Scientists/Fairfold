// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the fellowships list, one fellowship and each of its forms,
// at desktop width, at 320 px wide and at 200% zoom (ADR 0006), and at
// desktop width in the dark scheme, with the API's answers stubbed. In
// console-production they run under the production content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { consoleSession, stubApi } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SUBMISSION = uuid(1);
const programme = { id: uuid(2), title: 'Shoreline Fellowships' };
const round = { id: uuid(3), title: '2026' };
const fellow = { id: uuid(4), name: 'Mary Somerville', current: true };
const host = { id: uuid(5), name: 'Eastmere Observatory', current: true };
const staff = { membershipId: uuid(6), name: 'Jo Bloggs' };

const fellowship = {
  id: uuid(7),
  title: 'Charting the tidal pools',
  host,
  startsOn: '2026-01-05',
  firstEndsOn: '2027-01-04',
  endsOn: '2027-03-31',
  timePercent: 60,
  cohort: '2026',
  standing: 'paused',
  people: [
    {
      id: uuid(8),
      person: { id: uuid(9), name: 'Caroline Herschel', current: true },
      role: 'supervisor',
      startsOn: '2026-01-05',
      endsOn: null,
    },
  ],
  reviews: [
    {
      id: uuid(10),
      title: 'Second review',
      dueOn: '2027-01-04',
      overdue: false,
      calledOff: false,
      held: null,
    },
    {
      id: uuid(11),
      title: 'First review',
      dueOn: '2026-06-01',
      overdue: false,
      calledOff: false,
      held: {
        on: '2026-06-03',
        outcome: 'on_track',
        note: 'Fieldwork is ahead of plan.',
        recordedBy: staff,
      },
    },
  ],
  changes: [
    {
      id: uuid(12),
      kind: 'pause',
      reason: 'agreed_leave',
      effectiveOn: '2026-09-01',
      expectedBackOn: '2026-10-01',
      endsOnBefore: '2027-03-31',
      endsOnAfter: '2027-03-31',
      recordedBy: staff,
      recordedAt: '2026-08-20T09:00:00.000Z',
    },
    {
      id: uuid(13),
      kind: 'extension',
      reason: 'more_time',
      effectiveOn: '2026-07-01',
      expectedBackOn: null,
      endsOnBefore: '2027-01-04',
      endsOnAfter: '2027-03-31',
      recordedBy: staff,
      recordedAt: '2026-07-01T09:00:00.000Z',
    },
  ],
};

const view = {
  submission: { id: SUBMISSION, fellow, programme, round },
  applies: true,
  suggestedHost: host,
  stipend: {
    currency: 'GBP',
    awardMinor: 2400000,
    scheduledMinor: 1200000,
    paidMinor: 600000,
    afterEndMinor: 0,
    changes: 'directly',
  },
  fellowship,
};

const row = {
  submissionId: SUBMISSION,
  fellow: fellow.name,
  title: fellowship.title,
  host: host.name,
  programme,
  round,
  cohort: '2026',
  standing: 'paused',
  startsOn: fellowship.startsOn,
  endsOn: fellowship.endsOn,
  nextReview: { dueOn: '2027-01-04', overdue: false },
  lateBack: true,
};

const list = {
  hasProgramme: true,
  totals: {
    current: 1,
    paused: 1,
    upcoming: 0,
    ended: 3,
    needs: { set_up: 1, review_overdue: 0, late_back: 1, ending: 0 },
  },
  cohorts: [
    {
      cohort: '2026',
      fellows: 2,
      upcoming: 0,
      current: 2,
      finished: 0,
      endedEarly: 0,
      extended: 1,
      hosts: 2,
    },
    {
      cohort: '2025',
      fellows: 3,
      upcoming: 0,
      current: 0,
      finished: 2,
      endedEarly: 1,
      extended: 0,
      hosts: 3,
    },
  ],
  programmes: [programme],
  fellowships: [
    row,
    {
      ...row,
      submissionId: uuid(20),
      fellow: 'Ada Lovelace',
      title: '',
      cohort: null,
      standing: null,
      startsOn: null,
      endsOn: null,
      nextReview: null,
      lateBack: false,
    },
  ],
  matching: 2,
  page: 1,
  pages: 1,
};

const empty = {
  ...list,
  hasProgramme: false,
  totals: {
    current: 0,
    paused: 0,
    upcoming: 0,
    ended: 0,
    needs: { set_up: 0, review_overdue: 0, late_back: 0, ending: 0 },
  },
  cohorts: [],
  programmes: [],
  fellowships: [],
  matching: 0,
};

const permissions = [
  'grants.applications.read',
  'grants.applications.triage',
  'party.records.read',
];

const stub = (page: Page, change: Record<string, unknown> = {}, answer: unknown = list) =>
  stubApi(page, {
    'GET /auth/session': { status: 200, body: consoleSession({ permissions }) },
    'GET /console/fellowships': { status: 200, body: answer },
    [`GET /console/submissions/${SUBMISSION}/fellowship`]: {
      status: 200,
      body: { ...view, ...change },
    },
  });

async function openOne(page: Page, change: Record<string, unknown> = {}) {
  await stub(page, change);
  await page.goto(`/northfield/fellowships/${SUBMISSION}`);
  await expect(page.getByRole('heading', { level: 1, name: fellow.name })).toBeVisible();
}

/** The page with one of its forms open. */
const withForm =
  (button: string, change: Record<string, unknown> = {}) =>
  async (page: Page) => {
    await openOne(page, change);
    await page.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  };

const underWay = { fellowship: { ...fellowship, standing: 'active', changes: [] } };

const states = [
  {
    name: 'the list',
    open: async (page: Page) => {
      await stub(page);
      await page.goto('/northfield/fellowships');
      await expect(page.getByRole('link', { name: fellow.name }).first()).toBeVisible();
    },
  },
  {
    name: 'the list before there is a programme',
    open: async (page: Page) => {
      await stub(page, {}, empty);
      await page.goto('/northfield/fellowships');
      await expect(page.getByRole('heading', { level: 1, name: 'Fellowships' })).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
    },
  },
  { name: 'a paused fellowship', open: (page: Page) => openOne(page) },
  {
    name: 'one that is not set up',
    open: async (page: Page) => {
      await openOne(page, { fellowship: null });
      await expect(page.getByText('This fellowship is not set up yet')).toBeVisible();
    },
  },
  { name: 'setting one up', open: withForm('Set it up', { fellowship: null }) },
  { name: 'planning reviews', open: withForm('Plan reviews') },
  { name: 'recording a review', open: withForm('Record Second review') },
  { name: 'recording a return', open: withForm('Record the return') },
  { name: 'pausing', open: withForm('Pause', underWay) },
  { name: 'adding a person', open: withForm('Add a person') },
  { name: 'laying out the stipend', open: withForm('Lay out the instalments') },
  {
    name: 'an extension with a problem',
    open: async (page: Page) => {
      await withForm('Extend')(page);
      await page.getByRole('button', { name: 'Extend', exact: true }).last().click();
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

test('keeps the keyboard on what just happened after a change is saved', async ({ page }) => {
  await stubApi(page, {
    'GET /auth/session': { status: 200, body: consoleSession({ permissions }) },
    [`GET /console/submissions/${SUBMISSION}/fellowship`]: { status: 200, body: view },
    [`DELETE /console/submissions/${SUBMISSION}/fellowship/reviews/${uuid(10)}`]: {
      status: 200,
      body: { ...view, fellowship: { ...fellowship, reviews: fellowship.reviews.slice(1) } },
    },
  });
  await page.goto(`/northfield/fellowships/${SUBMISSION}`);
  await page.getByRole('button', { name: /^Remove Second review/ }).click();
  await page.getByRole('button', { name: 'Remove the review' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Second review is no longer planned.' }),
  ).toBeFocused();
});
