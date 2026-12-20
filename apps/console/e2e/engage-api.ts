// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the engage specs: a funder with the
// Communications tool on, one list and one segment, and a member who writes
// and sends mailings. It keeps the mailing the specs make, and sends it as
// the worker would: the first check of progress finds it sent. Answers are
// plain JSON in the shape of the contracts in modules/engage/src/contracts.

import type { Page } from '@playwright/test';

import { consoleSession, stubApi } from './auth-api.ts';
import type { Reply, SentRequest } from './auth-api.ts';

const ok = (body: unknown): Reply => ({ status: 200, body });
const created = (body: unknown): Reply => ({ status: 201, body });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const mailingId = uuid(1);
export const listId = uuid(2);
export const storyId = uuid(4);
const consentId = uuid(5);
const STAMP = '2026-11-01T09:00:00.000Z';

const manager = [
  'engage.mailings.read',
  'engage.mailings.manage',
  'engage.mailings.send',
  'engage.stories.manage',
];

interface Words {
  name: string;
  subject: string;
  body: string;
  audience: unknown;
  purpose: string | null;
}

interface Stored extends Words {
  id: string;
  state: 'draft' | 'queued' | 'sent' | 'cancelled';
  queuedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EngageStub {
  sent: SentRequest[];
  /** What the mailing holds now, or null before one is written. */
  mailing: () => Stored | null;
}

/** A published story with one person's consent, which the specs may withdraw. */
function storyStub() {
  let consentWithdrawn = false;
  const story = () => ({
    id: storyId,
    title: 'A harbour that sings again',
    body: 'Synthetic words about a choir the fund supports.\n\nA second paragraph.',
    state: consentWithdrawn ? 'withdrawn' : 'published',
    people: 1,
    consenting: consentWithdrawn ? 0 : 1,
    publishedAt: STAMP,
    withdrawnAt: consentWithdrawn ? STAMP : null,
    withdrawalReason: consentWithdrawn ? 'consent_withdrawn' : null,
    createdAt: STAMP,
    updatedAt: STAMP,
    consents: [
      {
        id: consentId,
        personId: uuid(6),
        personName: 'Ffion Synthetic',
        current: true,
        givenOn: '2026-10-20',
        givenHow: 'in_writing',
        withdrawnOn: consentWithdrawn ? '2026-11-02' : null,
        withdrawalReason: consentWithdrawn ? 'person_asked' : null,
      },
    ],
  });
  return {
    'GET /console/stories': () => {
      const summary = Object.fromEntries(
        Object.entries(story()).filter(([key]) => key !== 'body' && key !== 'consents'),
      );
      return ok({ stories: [summary] });
    },
    [`GET /console/stories/${storyId}`]: () => ok(story()),
    [`POST /console/stories/${storyId}/consents/${consentId}/withdraw`]: () => {
      consentWithdrawn = true;
      return ok(story());
    },
  };
}

/** 44 people in every audience, 40 of whom agreed. */
const estimate = {
  people: 44,
  allowed: 40,
  skipped: [
    { code: 'no_consent', people: 3 },
    { code: 'suppressed', people: 1 },
  ],
};

/** A funder with no mailings yet, which keeps the one the member writes. */
export async function stubEngage(
  page: Page,
  { permissions = manager }: { permissions?: string[] } = {},
): Promise<EngageStub> {
  let mailing: Stored | null = null;

  const counted = () => {
    const state = mailing?.state ?? 'draft';
    if (state === 'queued') {
      return {
        deliveries: { pending: 44, sent: 0, skipped: 0, failed: 0 },
        outcomes: [{ state: 'pending', code: null, people: 44 }],
      };
    }
    if (state === 'sent') {
      return {
        deliveries: { pending: 0, sent: 40, skipped: 4, failed: 0 },
        outcomes: [
          { state: 'sent', code: null, people: 40 },
          ...estimate.skipped.map((reason) => ({ state: 'skipped', ...reason })),
        ],
      };
    }
    if (state === 'cancelled') {
      return {
        deliveries: { pending: 0, sent: 0, skipped: 44, failed: 0 },
        outcomes: [{ state: 'skipped', code: 'cancelled', people: 44 }],
      };
    }
    return { deliveries: { pending: 0, sent: 0, skipped: 0, failed: 0 }, outcomes: [] };
  };
  const full = () =>
    mailing === null
      ? null
      : {
          formId: null,
          ...mailing,
          retries: 0,
          sendAfter: null,
          reactions: { unsubscribed: 0, bounced: 0 },
          ...counted(),
        };

  const sent = await stubApi(page, {
    'GET /auth/session': ok(consoleSession({ permissions, modules: ['grants', 'engage'] })),
    'GET /console/mailings': () => {
      const found = full();
      if (found === null) return ok({ mailings: [] });
      const summary = Object.fromEntries(
        Object.entries(found).filter(
          ([key]) => key !== 'body' && key !== 'outcomes' && key !== 'reactions',
        ),
      );
      return ok({ mailings: [summary] });
    },
    'GET /console/mailing-audiences': ok({
      lists: [{ id: listId, name: 'Newsletter readers' }],
      segments: [{ id: uuid(3), name: 'Past applicants' }],
      forms: [],
      purposes: [{ key: 'future_funding', label: 'Future funding opportunities', archived: false }],
    }),
    'GET /console/mailing-templates': ok({ templates: [] }),
    'POST /console/mailings': (body) => {
      mailing = {
        ...(body as Words),
        id: mailingId,
        state: 'draft',
        queuedAt: null,
        completedAt: null,
        createdAt: STAMP,
        updatedAt: STAMP,
      };
      return created(full());
    },
    [`GET /console/mailings/${mailingId}`]: () => {
      // The worker has been: a mailing read while it waits is found sent.
      if (mailing?.state === 'queued') mailing = { ...mailing, state: 'sent', completedAt: STAMP };
      return ok(full());
    },
    [`PUT /console/mailings/${mailingId}`]: (body) => {
      if (mailing !== null) mailing = { ...mailing, ...(body as Words) };
      return ok(full());
    },
    [`GET /console/mailings/${mailingId}/audience`]: ok(estimate),
    // Who it went to: two synthetic people once it has gone, whatever the filter.
    [`GET /console/mailings/${mailingId}/deliveries`]: () =>
      ok({
        deliveries:
          mailing?.state === 'sent'
            ? [
                {
                  id: uuid(7),
                  personId: uuid(8),
                  name: 'Ada Synthetic',
                  current: true,
                  state: 'sent',
                  code: null,
                  attemptedAt: STAMP,
                  retries: 0,
                },
                {
                  id: uuid(9),
                  personId: uuid(10),
                  name: 'Bryn Synthetic',
                  current: true,
                  state: 'skipped',
                  code: 'no_consent',
                  attemptedAt: STAMP,
                  retries: 0,
                },
              ]
            : [],
        nextCursor: null,
      }),
    [`POST /console/mailings/${mailingId}/send`]: () => {
      if (mailing !== null) mailing = { ...mailing, state: 'queued', queuedAt: STAMP };
      return ok(full());
    },
    [`POST /console/mailings/${mailingId}/cancel`]: () => {
      if (mailing !== null) mailing = { ...mailing, state: 'cancelled', completedAt: STAMP };
      return ok(full());
    },
    ...storyStub(),
  });
  return { sent, mailing: () => mailing };
}
