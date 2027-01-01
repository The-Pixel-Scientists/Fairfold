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
export const draftStoryId = uuid(11);
const pictureId = uuid(14);
const consentId = uuid(5);
const STAMP = '2026-11-01T09:00:00.000Z';

const manager = [
  'engage.mailings.read',
  'engage.mailings.manage',
  'engage.mailings.send',
  'engage.service.manage',
  'engage.stories.manage',
  'engage.page.manage',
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
        coversPictures: true,
      },
    ],
    pictures: [
      {
        id: pictureId,
        altText: 'A choir on a harbour wall',
        caption: 'The first evening.',
        credit: 'Ffion Synthetic',
        usageRight: 'permission',
        showsPeople: true,
        consentIds: [consentId],
        agreed: !consentWithdrawn,
        removedAt: null,
        updatedAt: STAMP,
      },
    ],
  });
  /** A second story, still a draft, to add a picture to. */
  const draft = () => ({
    ...story(),
    id: draftStoryId,
    title: 'Lights for the skate park',
    state: 'draft',
    publishedAt: null,
    pictures: [],
  });
  return {
    'GET /console/stories': () => {
      const summary = (whole: object) =>
        Object.fromEntries(
          Object.entries(whole).filter(([key]) => !['body', 'consents', 'pictures'].includes(key)),
        );
      return ok({ stories: [summary(story()), summary(draft())] });
    },
    [`GET /console/stories/${draftStoryId}`]: () => ok(draft()),
    [`GET /console/stories/${storyId}`]: () => ok(story()),
    [`POST /console/stories/${storyId}/consents/${consentId}/withdraw`]: () => {
      consentWithdrawn = true;
      return ok(story());
    },
  };
}

const overview = {
  mailings: { drafts: 1, waiting: 0, toRetry: 0 },
  stories: { drafts: 1, ready: 1, published: 1 },
  events: { upcoming: 2, toRecord: 0 },
  page: 'published',
  mailingService: null,
  months: Array.from({ length: 12 }, (_, at) => ({
    month: `2026-${String(at + 1).padStart(2, '0')}`,
    sent: at * 40,
    notSent: at,
  })),
};

/** The public page's settings, published, with one award on it. */
const publicPage = {
  id: uuid(12),
  settings: {
    heading: 'What we fund',
    introduction: 'We back people close to home.',
    showStories: true,
    showAwards: true,
    showAmounts: true,
    includeIndividuals: false,
    awardsFrom: null,
  },
  published: true,
  updatedAt: STAMP,
  address: 'https://apply.example.org/northfield/what-we-fund',
  hasGrants: true,
  figures: { awards: 1, stories: 1, heldBack: 0 },
};

const pageAwards = {
  awards: [
    {
      applicationId: uuid(13),
      recipient: 'Harbour Choir',
      programme: 'Culture Fund',
      round: 'Autumn 2026',
      awardedOn: '2026-10-01',
      amountMinor: 500_000,
      currency: 'GBP',
      heldBack: null,
    },
  ],
  total: 1,
  nextCursor: null,
};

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
/** A link to Mailchimp, from none at all to a list being sent, as the server answers each step. */
function serviceStub() {
  const counts = {
    toDo: 0,
    waiting: 0,
    sent: 0,
    left: 0,
    bounced: 0,
    stopped: 0,
    away: 0,
    refused: 0,
    replaced: 0,
    erased: 0,
    untagged: 0,
  };
  let link: Record<string, unknown> | null = null;
  let shares: unknown[] = [];
  const overview = () =>
    ok({
      link,
      audiences: link === null ? [] : [{ id: 'a1b2c3d4e5', name: 'Newsletter', people: 12 }],
      shares,
      counts: shares.length === 0 ? counts : { ...counts, sent: 1, left: 1, bounced: 1 },
      owed: { toDelete: 0, toStop: 0 },
      cannotLink: null,
    });
  const person = (n: number, name: string, state: string, code: string | null) => ({
    id: uuid(n),
    personId: uuid(n + 1),
    name,
    current: true,
    state,
    code,
    tags: state === 'sent' ? ['Newsletter readers'] : [],
    toDo: false,
    sentAt: STAMP,
    updatedAt: STAMP,
  });
  return {
    'GET /console/mailing-service': overview,
    'POST /console/mailing-service': () => {
      link = {
        id: uuid(30),
        service: 'mailchimp',
        accountName: 'Northfield Trust',
        audienceId: null,
        audienceName: null,
        purpose: null,
        status: 'working',
        problem: null,
        keyChangedAt: STAMP,
        syncedAt: null,
        createdAt: STAMP,
        endedAt: null,
      };
      return overview();
    },
    'PUT /console/mailing-service/audience': () => {
      link = {
        ...link,
        audienceId: 'a1b2c3d4e5',
        audienceName: 'Newsletter',
        purpose: 'future_funding',
      };
      return overview();
    },
    'POST /console/mailing-service/estimate': ok({
      people: 14,
      allowed: 9,
      notAgreed: 4,
      noAddress: 1,
    }),
    'POST /console/mailing-service/shares': () => {
      link = { ...link, syncedAt: STAMP };
      shares = [
        {
          id: uuid(31),
          audience: { kind: 'list', id: listId },
          name: 'Newsletter readers',
          tag: 'Newsletter readers',
          people: 1,
          problem: null,
          createdAt: STAMP,
        },
      ];
      return overview();
    },
    'GET /console/mailing-service/people': () =>
      ok({
        people: [
          person(32, 'Ada Synthetic', 'sent', null),
          person(34, 'Bryn Synthetic', 'left', 'left_before'),
          person(36, 'Carys Synthetic', 'bounced', null),
        ],
        nextCursor: null,
      }),
  };
}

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
    'GET /console/communications-overview': () => ok(overview),
    'GET /console/public-page': () => ok(publicPage),
    'GET /console/public-page/awards': () => ok(pageAwards),
    ...storyStub(),
    ...serviceStub(),
  });
  return { sent, mailing: () => mailing };
}
