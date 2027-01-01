// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers for the programme set-up screens: Community Spaces Fund and
// its round as the API would answer, and the requests the screens make. Not
// part of the app.

import { defaultEmailTemplates } from '@pixel-scientists/grants/contracts';
import type { ConfigHistory, Programme, Round, Stage } from '@pixel-scientists/grants/contracts';
import { openedAtHeader } from '@pixel-scientists/domain/api';
import { screen } from '@testing-library/react';
import { vi } from 'vitest';

import { consoleSession } from '../testing/api.ts';
import type { Reply, stubApi } from '../testing/api.ts';

export const ids = {
  programme: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
  round: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
  intake: 'c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f',
  review: 'd4e5f6a7-b8c9-4d0e-9f2a-3b4c5d6e7f80',
  decision: 'e5f6a7b8-c9d0-4e1f-8a3b-4c5d6e7f8091',
  need: 'f6a7b8c9-d0e1-4f2a-9b4c-5d6e7f8091a2',
  approach: 'a7b8c9d0-e1f2-4a3b-8c5d-6e7f8091a2b3',
  value: 'b8c9d0e1-f2a3-4b4c-9d6e-7f8091a2b3c4',
  author: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  acceptedEmail: 'c9d0e1f2-a3b4-4c5d-8e7f-8091a2b3c4d5',
  waitlistedEmail: 'd0e1f2a3-b4c5-4d6e-9f80-91a2b3c4d5e6',
  declinedEmail: 'e1f2a3b4-c5d6-4e7f-8091-a2b3c4d5e6f7',
  savedEmail: 'f2a3b4c5-d6e7-4f80-91a2-b3c4d5e6f708',
} as const;

export const pounds = (amount: number) => ({ amountMinor: amount * 100, currency: 'GBP' }) as const;

export const programme: Programme = {
  id: ids.programme,
  title: 'Community Spaces Fund',
  summary: 'Grants for places where neighbours meet.',
  description:
    'Funds repairs, equipment and running costs.\n\nOpen to charities and community groups.',
  status: 'draft',
  kind: 'grant',
  updatedAt: '2026-10-01T09:00:00.000Z',
};

export const round: Round = {
  id: ids.round,
  programmeId: ids.programme,
  title: 'Autumn 2026',
  opensAt: '2026-10-12T09:00',
  closesAt: '2026-11-02T17:00',
  timeZone: 'Europe/London',
  budget: pounds(150_000),
  awardMinimum: pounds(5_000),
  awardMaximum: pounds(25_000),
  latePolicy: 'refuse',
  reportDueSoonDays: 14,
  reportEscalateAfterDays: 28,
  budgetRequest: 'none',
  countriesRequest: 'none',
  updatedAt: '2026-10-01T09:00:00.000Z',
};

const assessment = { reviewKind: 'assessment', reviewsDueOn: null } as const;

export const stages: Stage[] = [
  { id: ids.intake, name: 'Intake', position: 1, ...assessment, criteria: [] },
  {
    id: ids.review,
    name: 'Review',
    position: 2,
    ...assessment,
    criteria: [
      {
        id: ids.need,
        label: 'Need',
        guidance: 'Is there evidence of local need?',
        weight: 5,
        scaleMin: 1,
        scaleMax: 5,
      },
      {
        id: ids.approach,
        label: 'Approach',
        guidance: '',
        weight: 3,
        scaleMin: 1,
        scaleMax: 5,
      },
      {
        id: ids.value,
        label: 'Value for money',
        guidance: '',
        weight: 2,
        scaleMin: 1,
        scaleMax: 5,
      },
    ],
  },
  { id: ids.decision, name: 'Decision', position: 3, ...assessment, criteria: [] },
];

export const templates = {
  accepted: { id: ids.acceptedEmail, ...defaultEmailTemplates.accepted, version: 1 },
  waitlisted: { id: ids.waitlistedEmail, ...defaultEmailTemplates.waitlisted, version: 1 },
  declined: { id: ids.declinedEmail, ...defaultEmailTemplates.declined, version: 2 },
};

export const history: ConfigHistory = {
  versions: [
    {
      version: 2,
      createdAt: '2026-10-13T10:30:00.000Z',
      author: { membershipId: ids.author, name: 'Ada Reed' },
      changes: [{ path: 'closesAt', from: '2026-11-02T17:00', to: '2026-11-09T17:00' }],
    },
    {
      version: 1,
      createdAt: '2026-10-12T08:00:00.000Z',
      author: { membershipId: ids.author, name: null },
      changes: [{ path: 'title', from: null, to: 'Autumn 2026' }],
    },
  ],
};

/** The answers a test gives stubApi(), keyed like `GET /console/programmes`. */
export type Handlers = Parameters<typeof stubApi>[0];

export const SESSION = 'GET /auth/session';
export const manager = () => ({ [SESSION]: ok(consoleSession()) });

export const ok = (body: unknown): Reply => ({ status: 200, body });

/** The address of a route, like the key stubApi() answers by. */
export const api = {
  programmes: 'GET /console/programmes',
  programme: `GET /console/programmes/${ids.programme}`,
  updateProgramme: `PUT /console/programmes/${ids.programme}`,
  createProgramme: 'POST /console/programmes',
  rounds: `GET /console/programmes/${ids.programme}/rounds`,
  createRound: `POST /console/programmes/${ids.programme}/rounds`,
  round: `GET /console/rounds/${ids.round}`,
  updateRound: `PUT /console/rounds/${ids.round}`,
  stages: `GET /console/rounds/${ids.round}/stages`,
  setStages: `PUT /console/rounds/${ids.round}/stages`,
  setRubric: `PUT /console/stages/${ids.review}/rubric`,
  emails: `GET /console/programmes/${ids.programme}/email-templates`,
  testEmail: 'POST /console/email-templates/test-sends',
  setEmails: `PUT /console/programmes/${ids.programme}/email-templates`,
  programmeHistory: `GET /console/programmes/${ids.programme}/history`,
  roundHistory: `GET /console/rounds/${ids.round}/history`,
  reminders: `GET /console/rounds/${ids.round}/reminder-setting`,
  setReminders: `PUT /console/rounds/${ids.round}/reminder-setting`,
  reviewKinds: 'GET /console/review-kinds',
  nameReviewKind: 'PUT /console/review-kinds',
  programmeArea: `GET /console/programmes/${ids.programme}/area`,
  saveArea: `PUT /console/programmes/${ids.programme}/area`,
  programmeTerms: `GET /console/programmes/${ids.programme}/terms`,
  saveTerms: `PUT /console/programmes/${ids.programme}/terms`,
  programmeCase: `GET /console/programmes/${ids.programme}/case`,
  saveCase: `PUT /console/programmes/${ids.programme}/case`,
  submitCase: `POST /console/programmes/${ids.programme}/case/submit`,
  approveCase: `POST /console/programmes/${ids.programme}/case/approve`,
  caseChoices: 'GET /console/programme-case-choices',
} as const;

/** A programme with no case written yet. */
export const noCase = {
  programmeId: ids.programme,
  status: 'none',
  activity: 'grant_making',
  need: '',
  strategicFit: '',
  outcomes: '',
  indicators: '',
  risks: '',
  sponsor: null,
  budgetHolder: null,
  budgetMinor: null,
  boardDecision: null,
  approval: null,
  requestedBy: null,
  mine: false,
  complete: false,
  updatedAt: null,
  updatedBy: null,
} as const;

/** What a round's page reads, and the reads the programme page makes. */
export const reads = {
  [api.programme]: ok(programme),
  [api.rounds]: ok({ rounds: [round] }),
  [api.emails]: ok(templates),
  [api.programmeHistory]: ok(history),
  [api.round]: ok(round),
  [api.stages]: ok({ stages }),
  [api.roundHistory]: ok(history),
  [api.reviewKinds]: ok({ kinds: [] }),
  [api.programmeArea]: ok({ words: '', postcodes: [], updatedAt: null }),
  [api.programmeTerms]: ok({ terms: '', updatedAt: null }),
  [api.programmeCase]: ok(noCase),
};

export const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

/** The item at an index, which a test has already seen is there. */
export function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`There is no item ${String(index)}.`);
  return item;
}

/** When the copy behind each save of `key` was last changed, as it was sent: null where it said nothing. */
export const openedAts = (key: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url, init]) => `${init?.method ?? 'GET'} ${(url as string).replace(/^\/api/, '')}` === key,
    )
    .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
