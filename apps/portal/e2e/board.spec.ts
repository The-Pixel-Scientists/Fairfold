// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The trustees' pages (#394, ADR 0069): axe checks of each page at desktop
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

const board = { id: uuid(1), name: 'Board of trustees' };
const committee = { id: uuid(9), name: 'Grants committee' };
const planned = {
  id: uuid(2),
  board,
  title: 'Winter meeting',
  heldOn: '2027-01-15',
  location: 'Town hall, committee room 2',
  status: 'planned',
  minutesApproved: false,
  decisions: 0,
  attendance: null,
};
const held = {
  ...planned,
  id: uuid(4),
  title: 'Autumn meeting',
  heldOn: '2026-10-08',
  status: 'held',
  attendance: 'apologies',
  decisions: 1,
};
const decision = {
  id: uuid(3),
  title: 'Reserves policy',
  text: 'To hold six months of running costs in reserve.',
  outcome: 'Approved',
  decidedOn: '2026-10-08',
  votes: { for: 4, against: 0, abstained: 1 },
  board,
  meetingId: held.id,
};
const policy = {
  id: uuid(5),
  title: 'Conflicts of interest',
  summary: 'What to declare, and when.',
  category: 'Governance',
  versionId: uuid(6),
  number: 2,
  effectiveOn: '2026-11-01',
  asked: true,
  readAt: null,
};
const interests = {
  today: '2026-12-22',
  interests: [
    {
      id: uuid(7),
      nature: 'Trusteeship',
      summary: 'Trustee of the sailing club, which hires its hall to groups we fund.',
      declaredOn: '2024-07-05',
      endedOn: null,
      organisationName: null,
    },
  ],
  confirmedOn: '2025-12-07',
  dueOn: '2026-12-07',
};
const proposal = {
  id: uuid(11),
  board,
  title: 'Move money to the Digital Inclusion Fund',
  closesOn: '2026-12-30',
  status: 'open',
  answered: 2,
  asked: 5,
  decision: null,
  open: true,
  choice: null,
};
const settled = {
  ...proposal,
  id: uuid(12),
  title: 'Renew the insurance',
  closesOn: '2026-11-17',
  status: 'decided',
  answered: 4,
  decision: { id: uuid(13), outcome: 'Approved', decidedOn: '2026-11-17' },
  open: false,
  choice: 'for',
};
const lists = { total: 30, page: 1, pages: 2, boards: [board, committee] };

const inside = {
  ...applicantSession(),
  modules: ['governance'],
  permissions: ['governance.boards.join', 'governance.boards.attend'],
};

const stub = (page: Page) =>
  stubApi(page, {
    'GET /auth/session': ok(inside),
    'GET /portal/board': ok({
      today: '2026-12-22',
      boards: [
        {
          ...board,
          kind: 'Board',
          description: 'They set the budget and agree policy.',
          role: 'Chair',
          startedOn: '2022-12-23',
          termEndsOn: null,
          members: [
            { name: 'Mary Somerville', role: 'Chair' },
            { name: null, role: 'Member' },
          ],
        },
      ],
      upcoming: [planned],
      proposals: [{ id: proposal.id, title: proposal.title, board, closesOn: proposal.closesOn }],
      policiesToRead: 1,
      interests: 1,
      confirmedOn: '2025-12-07',
      confirmationDue: true,
      held: 4,
      present: 3,
    }),
    'GET /portal/board/meetings': ok({ ...lists, meetings: [planned, held] }),
    [`GET /portal/board/meetings/${held.id}`]: ok({
      ...held,
      agenda: [{ title: 'Reserves', notes: 'The treasurer to speak.' }],
      minutes: null,
      recorded: [decision],
      comments: [
        {
          id: uuid(16),
          name: 'Noor Khan',
          staff: false,
          own: false,
          text: 'Is the reserves policy still the one from 2024?',
          at: '2026-12-20T10:00:00.000Z',
        },
        {
          id: uuid(17),
          name: 'Tomos Bevan',
          staff: true,
          own: false,
          text: 'Yes, and it is up for review at this meeting.',
          at: '2026-12-20T11:00:00.000Z',
        },
      ],
      takesComments: true,
    }),
    'GET /portal/board/decisions': ok({ ...lists, decisions: [decision] }),
    'GET /portal/board/proposals': ok({
      today: '2026-12-22',
      total: 2,
      page: 1,
      pages: 1,
      proposals: [proposal, settled],
    }),
    [`GET /portal/board/proposals/${proposal.id}`]: ok({
      ...proposal,
      today: '2026-12-22',
      text: 'The fund has more good applications than money.\n\nWe ask you to move £6,000.',
      reading: 'as-first-put',
      subjects: ['Harbour Lunch Club'],
      answeredAt: null,
      conflict: 'warn',
      votes: null,
      comments: [
        {
          id: uuid(14),
          name: 'Noor Khan',
          staff: false,
          own: false,
          text: 'Does this leave enough for the spring?',
          at: '2026-12-21T10:00:00.000Z',
        },
        {
          id: uuid(15),
          name: 'Tomos Bevan',
          staff: true,
          own: false,
          text: 'Yes.',
          at: '2026-12-21T11:00:00.000Z',
        },
      ],
    }),
    [`GET /portal/board/proposals/${settled.id}`]: ok({
      ...settled,
      today: '2026-12-22',
      text: 'The broker compared four insurers.',
      reading: 'as-first-put',
      subjects: [],
      answeredAt: '2026-11-10T10:00:00.000Z',
      conflict: null,
      votes: { for: 4, against: 0, abstained: 0 },
      comments: [],
    }),
    'GET /portal/board/policies': ok({
      policies: [
        policy,
        { ...policy, id: uuid(8), title: 'Reserves', readAt: '2026-12-01T09:00:00.000Z' },
      ],
    }),
    [`GET /portal/board/policies/${policy.id}`]: ok({
      ...policy,
      body: 'Say so before we talk about it.\n\nLeave the room if you are asked to.',
      file: { id: uuid(10), name: 'conflicts-of-interest.pdf', bytes: 48_213 },
      changeNote: 'Gifts are now covered.',
    }),
    'GET /portal/board/interests': ok(interests),
    [`PUT /portal/board/proposals/${proposal.id}/answer`]: {
      status: 400,
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'Check the form.',
        errors: [
          {
            field: 'body.conflictConfirmed',
            message: 'Choose Take no part, or confirm that you still want to vote.',
          },
        ],
      },
    },
  });

const at = (path: string, heading: string) => async (page: Page) => {
  await stub(page);
  await page.goto(`/northfield/board${path}`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.getByText(/^Loading/)).toHaveCount(0);
};

const states = [
  { name: 'the first page', open: at('', 'Your board') },
  { name: 'the meetings', open: at('/meetings', 'Meetings') },
  { name: 'a meeting', open: at(`/meetings/${held.id}`, 'Autumn meeting') },
  { name: 'the decisions', open: at('/decisions', 'Decisions') },
  {
    name: 'the decisions between meetings',
    open: at('/proposals', 'Decisions between meetings'),
  },
  {
    name: 'something to decide, with an interest declared',
    open: async (page: Page) => {
      await at(`/proposals/${proposal.id}`, proposal.title)(page);
      await page.getByRole('radio', { name: 'For', exact: true }).check();
      await page.getByRole('button', { name: 'Send your answer' }).click();
      await expect(page.getByRole('alert')).toBeVisible();
    },
  },
  {
    name: 'something the group has decided',
    open: at(`/proposals/${settled.id}`, settled.title),
  },
  { name: 'the policies', open: at('/policies', 'Policies') },
  { name: 'a policy to read', open: at(`/policies/${policy.id}`, 'Conflicts of interest') },
  { name: 'their interests', open: at('/interests', 'Your interests') },
  {
    name: 'the end an interest dialog',
    open: async (page: Page) => {
      await at('/interests', 'Your interests')(page);
      await page.getByRole('button', { name: /^This no longer holds/ }).click();
      await expect(page.getByRole('dialog', { name: 'End this interest?' })).toBeVisible();
    },
  },
  {
    name: 'an invitation',
    open: at(`/join#token=${'a'.repeat(43)}`, 'Join your board pages'),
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
      test(`@a11y the trustees' pages: ${state.name} has no axe violations`, async ({ page }) => {
        await state.open(page);
        await expectNoViolations(page);
        await expectNoHorizontalScroll(page);
      });
    }
  });
}
