// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Axe checks for the community votes list, a vote in each state it passes
// through and each of its forms, at desktop width, at 320 px wide and at 200%
// zoom (ADR 0006), and at desktop width in the dark scheme, with the API's
// answers stubbed. In console-production they run under the production
// content security policy.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';
import type { Page } from '@playwright/test';

import { consoleSession, stubApi } from './auth-api.ts';
import { expectNoHorizontalScroll, expectNoViolations, variants } from './auth-axe.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VOTE = uuid(1);
const TITLE = 'Harbour Pot: you decide';
const programme = { id: uuid(2), title: 'Harbour Community Pot' };
const round = { id: uuid(3), title: 'Winter' };
const staff = { membershipId: uuid(4), name: 'Jo Bloggs' };

const options = ['Hot breakfasts on the quay', 'A library that comes to you'].map(
  (title, index) => ({
    id: uuid(10 + index),
    submission: { id: uuid(20 + index), applicant: `Coastal Group ${String(index + 1)}` },
    title,
    summary: 'What it would do, and who it is for.',
    costMinor: null,
    agreed: index === 0,
    outcome: null as { goesForward: boolean; reason: string } | null,
    decisionReleased: false,
  }),
);

const count = {
  number: 1,
  countedAt: '2026-12-16T09:00:00.000Z',
  countedBy: staff,
  voters: 412,
  ballots: 187,
  agrees: true,
  results: options.map(({ id }, index) => ({
    optionId: id,
    votes: 120 - index * 53,
    score: 120 - index * 53,
    place: index + 1,
    tied: false,
  })),
  digest: 'ab'.repeat(32),
};

const draft = {
  id: VOTE,
  title: TITLE,
  introduction: 'We have £15,000 for small projects this winter.',
  eligibility: 'I live in Northfield and I am 14 or over.',
  round,
  programme,
  kind: 'one',
  maxChoices: null,
  budgetMinor: null,
  currency: 'GBP',
  opensAt: '2026-12-01T09:00',
  closesAt: '2026-12-15T17:00',
  timeZone: 'Europe/London',
  signUp: true,
  postcodeAreas: ['EX4', 'EX5'],
  keepVotersDays: 180,
  state: 'draft',
  publicUrl: `https://apply.example/northfield/votes/${VOTE}`,
  options,
  register: {
    voters: 0,
    listed: 0,
    signedUp: 0,
    codes: 0,
    waiting: 0,
    sending: 0,
    failed: 0,
    remindedAt: null,
  },
  turnout: [] as { day: string; ballots: number }[],
  toFinish: ['Add some voters, print codes, or let people sign up.'],
  counts: [] as object[],
  outcomeNote: '',
  updatedBy: staff,
  updatedAt: '2026-11-20T09:00:00.000Z',
};

const open = {
  ...draft,
  state: 'open',
  toFinish: [],
  register: {
    ...draft.register,
    voters: 412,
    listed: 200,
    signedUp: 112,
    codes: 100,
    waiting: 6,
    failed: 1,
  },
  turnout: [
    { day: '2026-12-01', ballots: 120 },
    { day: '2026-12-02', ballots: 67 },
  ],
};
const counted = { ...open, state: 'counted', counts: [count] };
const confirmed = {
  ...counted,
  state: 'confirmed',
  options: options.map((option, index) => ({
    ...option,
    outcome: { goesForward: index === 0, reason: '' },
    decisionReleased: true,
  })),
};

const voters = {
  voters: [
    {
      id: uuid(30),
      route: 'list',
      email: 'sam@voters.example',
      name: 'Sam Whitby',
      batch: '',
      link: 'none',
      addedAt: '2026-11-25T09:00:00.000Z',
      voted: null,
    },
    {
      id: uuid(31),
      route: 'code',
      email: null,
      name: '',
      batch: 'Library',
      link: 'none',
      addedAt: '2026-11-25T09:00:00.000Z',
      voted: null,
    },
  ],
  batches: [{ batch: 'Library', codes: 100 }],
  matching: 2,
  page: 1,
  pages: 1,
};

const row = {
  id: VOTE,
  title: TITLE,
  round,
  programme,
  kind: 'one',
  state: 'open',
  opensAt: open.opensAt,
  closesAt: open.closesAt,
  options: 2,
  voters: 412,
  ballots: 187,
  needs: ['links'],
};

const list = {
  totals: {
    votes: 3,
    open: 1,
    ballots: 420,
    ballotsLastYear: 420,
    needs: { finish: 1, links: 1, count: 1, confirm: 0, publish: 0 },
  },
  history: [
    { id: uuid(40), title: 'Harbour Pot 2024', closedOn: '2024-12-15', voters: 300, ballots: 90 },
    { id: uuid(41), title: 'Harbour Pot 2025', closedOn: '2025-12-15', voters: 390, ballots: 143 },
  ],
  programmes: [programme],
  votes: [row, { ...row, id: uuid(42), title: 'Young people’s vote', state: 'draft', needs: [] }],
  matching: 2,
  page: 1,
  pages: 1,
};
const none = {
  ...list,
  totals: {
    votes: 0,
    open: 0,
    ballots: 0,
    ballotsLastYear: 0,
    needs: { finish: 0, links: 0, count: 0, confirm: 0, publish: 0 },
  },
  history: [],
  programmes: [],
  votes: [],
  matching: 0,
};

const permissions = [
  'grants.applications.read',
  'grants.applications.triage',
  'grants.programmes.manage',
  'grants.decisions.record',
];

const stub = (page: Page, vote: object = open, answer: object = list) =>
  stubApi(page, {
    'GET /auth/session': { status: 200, body: consoleSession({ permissions }) },
    'GET /console/votes': { status: 200, body: answer },
    [`GET /console/votes/${VOTE}`]: { status: 200, body: vote },
    [`GET /console/votes/${VOTE}/voters`]: { status: 200, body: voters },
    [`GET /console/votes/${VOTE}/candidates`]: { status: 200, body: { candidates: [] } },
    [`POST /console/votes/${VOTE}/codes`]: {
      status: 200,
      body: { codes: ['K7QM-3XRW-9TBE', 'HARB-2345-WXYZ'] },
    },
    [`POST /console/votes/${VOTE}/count`]: { status: 200, body: counted },
  });

async function openVote(page: Page, vote: object, tab?: string) {
  await stub(page, vote);
  await page.goto(`/northfield/votes/${VOTE}`);
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  if (tab !== undefined) await page.getByRole('tab', { name: tab }).click();
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
}

/** A tab of the page with one of its forms open, and the keyboard in its first box. */
const withForm = (vote: object, tab: string, button: string | RegExp) => async (page: Page) => {
  await openVote(page, vote, tab);
  await page.getByRole('button', { name: button }).first().click();
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await expect(page.locator('form :focus')).toHaveCount(1);
};

async function openSlips(page: Page) {
  await withForm(open, 'Voters', 'Make printed codes')(page);
  await page.getByRole('textbox', { name: 'Where they are going' }).fill('Library');
  await page.getByRole('button', { name: 'Make the codes' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Printed voting codes' })).toBeVisible();
}

const states = [
  {
    name: 'the list',
    open: async (page: Page) => {
      await stub(page);
      await page.goto('/northfield/votes');
      await expect(page.getByRole('link', { name: TITLE })).toBeVisible();
    },
  },
  {
    name: 'the list before there is a vote',
    open: async (page: Page) => {
      await stub(page, open, none);
      await page.goto('/northfield/votes');
      await expect(page.getByRole('heading', { level: 1, name: 'Community votes' })).toBeVisible();
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
    },
  },
  { name: 'a vote being set up', open: (page: Page) => openVote(page, draft, 'Ballot') },
  { name: 'the register', open: (page: Page) => openVote(page, open, 'Voters') },
  { name: 'the turnout', open: (page: Page) => openVote(page, open, 'Turnout') },
  { name: 'a count', open: (page: Page) => openVote(page, counted, 'Count and outcome') },
  {
    name: 'an outcome to publish',
    open: (page: Page) => openVote(page, confirmed, 'Count and outcome'),
  },
  { name: 'changing how it works', open: withForm(draft, 'How it works', /^Change/) },
  { name: 'changing the words on the ballot', open: withForm(draft, 'Ballot', /^Change/) },
  { name: 'moving the closing time', open: withForm(open, 'Voters', 'Give people longer') },
  { name: 'adding voters', open: withForm(open, 'Voters', 'Add voters') },
  {
    name: 'confirming the outcome',
    open: withForm(counted, 'Count and outcome', 'Confirm the outcome'),
  },
  { name: 'the printed slips', open: openSlips },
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

test('gives the keyboard back to the button after somebody cancels', async ({ page }) => {
  await withForm(open, 'Voters', 'Add voters')(page);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add voters' })).toBeFocused();
});

test('says the votes are counted, and shows the count', async ({ page }) => {
  await openVote(page, { ...open, state: 'closed' }, 'Count and outcome');
  await page.getByRole('button', { name: 'Count the votes' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'The votes are counted.' }),
  ).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Checks on the count' })).toBeVisible();
});

test('asks before codes that nobody has kept are left', async ({ page }) => {
  await openSlips(page);
  await page.getByRole('button', { name: 'Back to the vote' }).click();
  await expect(page.getByRole('dialog', { name: 'Leave without printing?' })).toBeVisible();
});
