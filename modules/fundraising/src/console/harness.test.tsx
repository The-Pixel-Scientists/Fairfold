// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers: the member's session, Fundraising's pages and a stand-in for
// the API that records every request, so nothing unexpected is sent.

import { Router, SessionProvider } from '@pixel-scientists/ui';
import type { RouteDefinition, SessionData } from '@pixel-scientists/ui';
import { configure, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  shippedFundraisingSettings,
  type Ask,
  type Claim,
  type FundraisingChoices,
  type SavedFundraisingSettings,
  type Gift,
  type GiftRow,
  type PromiseRecord,
  type SupporterName,
} from '../contracts/index.ts';
import Landing, { fundraisingConsoleRoutes } from './index.ts';
import { FUNDRAISING_PATH } from './paths.ts';

/** Each page loads its code when first opened, which a busy machine can slow past a second. */
configure({ asyncUtilTimeout: 5000 });

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const northfield = { id: id(900), tenant: { slug: 'northfield', name: 'Northfield Foundation' } };

export function session(...permissions: string[]): SessionData & { modules: string[] } {
  return {
    mfa: 'complete',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { email: 'ada@example.org' },
    permissions: ['fundraising.records.read', ...permissions],
    activeMembership: northfield,
    memberships: [northfield],
    modules: ['fundraising'],
  };
}

export const fundraiser = session(
  'fundraising.gifts.manage',
  'fundraising.campaigns.manage',
  'fundraising.settings.manage',
);
export const claimer = session('fundraising.gifts.manage', 'fundraising.claims.manage');

const routes: readonly RouteDefinition[] = [
  { path: FUNDRAISING_PATH, title: 'Fundraising', component: Landing },
  ...fundraisingConsoleRoutes,
];

interface Reply {
  status: number;
  body?: unknown;
}
type Handler = Reply | ((body: unknown) => Reply);

/** Answers fetch for the keys given, such as `GET /gifts`, and records every request. */
export function stubFetch(handlers: Record<string, Handler>) {
  const sent: { key: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      const { pathname, searchParams } = new URL(url, window.location.origin);
      // Only what was asked for: a list's query is sent with each default filled in.
      for (const [name, value] of [...searchParams]) {
        if (value === '' || (name === 'page' && value === '1')) searchParams.delete(name);
      }
      const search = searchParams.size === 0 ? '' : `?${searchParams.toString()}`;
      const key = `${init.method ?? 'GET'} ${pathname.replace(/^\/api\/console/, '')}${search}`;
      const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      sent.push({ key, body });
      const handler = handlers[key];
      if (handler === undefined) return Promise.reject(new Error(`Unexpected request: ${key}`));
      const reply = typeof handler === 'function' ? handler(body) : handler;
      return Promise.resolve(
        new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
          status: reply.status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
  return {
    /** What was sent under a key, in order. */
    to: (key: string) => sent.filter((request) => request.key === key).map(({ body }) => body),
  };
}

export const ok = (body: unknown, status = 200): Reply => ({ status, body });

/** What the API answers when it refuses, with what is wrong in each field where it names any. */
export const refused = (detail: string, errors?: { field: string; message: string }[]): Reply => {
  const status = errors === undefined ? 409 : 400;
  return {
    status,
    body: { type: 'about:blank', title: 'Problem', status, detail, requestId: 'test', errors },
  };
};

export function open(path: string, signedIn: SessionData): void {
  window.history.replaceState(null, '', path);
  render(
    <SessionProvider load={() => Promise.resolve(signedIn)} signOut={() => Promise.resolve()}>
      <Router routes={routes} />
    </SessionProvider>,
  );
}

export const GIFT = id(1);
export const CAMPAIGN = id(2);
export const PROMISE = id(3);
export const ASK = id(4);
export const CLAIM = id(5);
export const LETTER = id(6);
export const TODAY = '2026-12-22';

export const ada: SupporterName = { id: id(10), name: 'Ada Morgan', kind: 'person' };
export const trust: SupporterName = { id: id(11), name: 'The Marram Trust', kind: 'organisation' };
export const winter = { id: CAMPAIGN, name: 'Warm Winter' };
export const staff = { membershipId: id(50), name: 'Sam Okoro' };
const transfer = { key: 'transfer', label: 'Bank transfer' };
const stamp = '2026-12-01T09:00:00.000Z';

export const settings: SavedFundraisingSettings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  ...shippedFundraisingSettings,
  giftAid: { ...shippedFundraisingSettings.giftAid, charityName: 'Northfield Foundation' },
};

export const choices: FundraisingChoices = {
  campaigns: [{ ...winter, parentId: null, currency: 'GBP', fundId: null }],
  funds: [],
  staff: [staff],
  currencies: ['GBP'],
  base: 'GBP',
  today: TODAY,
  mayAddPeople: true,
  purposes: [{ key: 'supporter_news', label: 'News for supporters' }],
};

export const formReads = {
  'GET /fundraising-settings': ok(settings),
  'GET /fundraising-choices': ok(choices),
};

export const page = { total: 0, page: 1, pageSize: 25 };

export const giftRow = (change: Partial<GiftRow> = {}): GiftRow => ({
  id: GIFT,
  donor: ada,
  estate: null,
  receivedOn: '2026-12-10',
  amountMinor: 5_000,
  currency: 'GBP',
  method: transfer,
  reference: 'BACS 104',
  campaign: winter,
  fund: null,
  aid: 'ready',
  thanked: false,
  voidReason: null,
  ...change,
});

export const gift = (change: Partial<Gift> = {}): Gift => ({
  ...giftRow(),
  restriction: '',
  source: null,
  benefitMinor: 0,
  giftAidBar: null,
  taxMinor: 1_250,
  claimBy: '2031-03-31',
  declarationId: id(20),
  claim: null,
  smallClaims: [],
  givenBack: null,
  givenBackOn: null,
  payment: null,
  deposit: null,
  replaces: null,
  replacedBy: null,
  thanksWanted: true,
  letters: [],
  note: '',
  importName: null,
  recordedBy: staff,
  recordedAt: stamp,
  voidedBy: null,
  voidedAt: null,
  fixed: false,
  updatedAt: stamp,
  ...change,
});

export const promise = (change: Partial<PromiseRecord> = {}): PromiseRecord => ({
  id: PROMISE,
  kind: 'regular',
  donor: ada,
  amountMinor: 2_000,
  currency: 'GBP',
  frequency: 'monthly',
  method: { key: 'standing_order', label: 'Standing order' },
  startsOn: '2026-10-01',
  endsOn: null,
  campaign: null,
  state: 'missed',
  receivedMinor: 4_000,
  missedMinor: 2_000,
  next: { dueOn: '2027-01-01', amountMinor: 2_000 },
  fund: null,
  ask: null,
  note: '',
  stoppedOn: null,
  stopReason: '',
  dates: [
    { dueOn: '2026-10-01', amountMinor: 2_000, state: 'paid' },
    { dueOn: '2026-11-01', amountMinor: 2_000, state: 'paid' },
    { dueOn: '2026-12-01', amountMinor: 2_000, state: 'missed' },
    { dueOn: '2027-01-01', amountMinor: 2_000, state: 'coming' },
  ],
  planned: [],
  gifts: 2,
  waivedMinor: 0,
  recordedBy: staff,
  recordedAt: stamp,
  updatedAt: stamp,
  ...change,
});

export const ask = (change: Partial<Ask> = {}): Ask => ({
  id: ASK,
  name: 'Three years of the minibus',
  party: trust,
  kind: { key: 'trust', label: 'Trust or foundation' },
  stage: { key: 'asked', label: 'Asked', outcome: 'open' },
  stageSince: '2026-11-01',
  amountMinor: 4_000_000,
  currency: 'GBP',
  likelihood: 40,
  decisionOn: '2026-12-01',
  owner: staff,
  nextStep: 'Ring them',
  nextOn: null,
  late: true,
  receivedMinor: 0,
  campaign: null,
  fund: null,
  note: '',
  gifts: 0,
  promises: [],
  counted: false,
  closedOn: null,
  createdBy: staff,
  createdAt: stamp,
  updatedAt: stamp,
  ...change,
});

export const claim = (change: Partial<Claim> = {}): Claim => ({
  id: CLAIM,
  number: 7,
  status: 'draft',
  toOn: TODAY,
  gifts: 1,
  donors: 1,
  donationsMinor: 5_000,
  adjustmentMinor: 250,
  smallMinor: 0,
  taxMinor: 1_000,
  sentOn: null,
  settledOn: null,
  receivedMinor: null,
  ratePercent: 20,
  updatedAt: stamp,
  charityName: 'Northfield Foundation',
  firstGiftOn: '2026-12-10',
  overseas: 0,
  hmrcReference: null,
  note: '',
  small: [],
  lines: [
    {
      id: id(30),
      giftId: GIFT,
      donorId: ada.id,
      donor: 'Ms Ada Morgan',
      givenOn: '2026-12-10',
      donationMinor: 5_000,
      overseas: false,
      givesBack: false,
    },
    {
      id: id(31),
      giftId: id(32),
      donorId: ada.id,
      donor: null,
      givenOn: '2026-06-01',
      donationMinor: 1_000,
      overseas: false,
      givesBack: true,
    },
  ],
  linesTotal: 2,
  page: 1,
  pageSize: 50,
  ...change,
});

describe('the test helpers', () => {
  it('refuse a request no test expected', async () => {
    stubFetch({});
    await expect(fetch('/api/console/gifts', { method: 'GET' })).rejects.toThrow(
      'Unexpected request: GET /gifts',
    );
  });
});
