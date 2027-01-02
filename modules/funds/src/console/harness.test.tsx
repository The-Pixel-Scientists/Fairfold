// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers: the member's session, the Fund Accounting pages and a
// stand-in for the API that records every request, so nothing unexpected is
// sent.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { Router, SessionProvider } from '@pixel-scientists/ui';
import type { RouteDefinition, SessionData } from '@pixel-scientists/ui';
import { configure, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type {
  AccountsFigureRow,
  AccountsFigures,
  ChargeRule,
  ChargeRuleList,
  DonorViews,
  DueCharge,
  DueChargeList,
  EntryList,
  EntryRow,
  Fund,
  FundCharge,
  FundCharges,
  FundRow,
  FundsOverview,
  Left,
  Move,
  Period,
  Statement,
  UseDetail,
} from '../contracts/index.ts';
import Landing, { fundsConsoleRoutes } from './index.ts';
import { FUNDS_PATH } from './paths.ts';

/** Each page loads its code when first opened, which a busy machine can slow past a second. */
configure({ asyncUtilTimeout: 5000 });

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const northfield = { id: id(900), tenant: { slug: 'northfield', name: 'Northfield Foundation' } };

export function session(permissions: string[] = []): SessionData & { modules: string[] } {
  return {
    mfa: 'complete',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { email: 'ada@example.org' },
    permissions: ['funds.records.read', ...permissions],
    activeMembership: northfield,
    memberships: [northfield],
    modules: ['funds'],
  };
}

export const manager = session(['funds.funds.manage', 'funds.uses.manage', 'funds.moves.request']);
export const approver = session(['funds.moves.approve']);

const routes: readonly RouteDefinition[] = [
  { path: FUNDS_PATH, title: 'Fund Accounting', component: Landing },
  ...fundsConsoleRoutes,
];

interface Reply {
  status: number;
  body?: unknown;
}
/** `openedAt` is when the copy that a save was made from was last changed, as the save says. */
export type Handler = Reply | ((body: unknown, openedAt: string | null) => Reply);

/** Answers fetch for the keys given, such as `GET /funds`, and records every request. */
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
      const reply =
        typeof handler === 'function'
          ? handler(body, new Headers(init.headers).get(openedAtHeader))
          : handler;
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

export const ok = (body: unknown): Reply => ({ status: 200, body });

/** What the API answers when it refuses, with what is wrong in each field where it names any. */
export const refused = (detail: string, errors?: { field: string; message: string }[]): Reply => {
  const status = errors === undefined ? 409 : 400;
  return {
    status,
    body: { type: 'about:blank', title: 'Problem', status, detail, requestId: 'test', errors },
  };
};

/** Refuses the first save because somebody has saved since (ADR 0089), and keeps the time each was sent with. */
export const refusedOnce =
  (openedAt: (string | null)[], answer: unknown): Handler =>
  (_body, at) =>
    openedAt.push(at) === 1
      ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'test' } }
      : ok(answer);

export function open(path: string, signedIn: SessionData): void {
  window.history.replaceState(null, '', path);
  render(
    <SessionProvider load={() => Promise.resolve(signedIn)} signOut={() => Promise.resolve()}>
      <Router routes={routes} />
    </SessionProvider>,
  );
}

export const GENERAL = id(1);
export const COAST = id(2);
export const YEAR = id(10);
export const LAST_YEAR = id(11);
export const AWARD = id(20);
export const PAYMENT = id(21);
export const MOVE = id(30);
export const RULE = id(70);
export const FUND_CHARGE = id(71);

export const period = (overrides: Partial<Period> = {}): Period => ({
  id: YEAR,
  name: '2026 to 2027',
  startsOn: '2026-04-01',
  endsOn: '2027-03-31',
  closedAt: null,
  updatedAt: '2026-04-01T09:00:00.000Z',
  current: true,
  ...overrides,
});

export const lastYear = period({
  id: LAST_YEAR,
  name: '2025 to 2026',
  startsOn: '2025-04-01',
  endsOn: '2026-03-31',
  current: false,
});

export const figures = (budget: number | null, spent = 0, promised = 0) => ({
  budgetMinor: budget,
  spentMinor: spent,
  promisedMinor: promised,
  freeMinor: budget === null ? null : budget - spent - promised,
});

const unrestricted = {
  key: 'unrestricted',
  label: 'Unrestricted',
  treatment: 'unrestricted',
} as const;
const restricted = { key: 'gift', label: 'Named gift', treatment: 'restricted' } as const;

export const left = (overrides: Partial<Left> = {}): Left => ({
  asAt: '2026-11-30',
  startMinor: 500_000,
  receivedMinor: 120_000,
  investedMinor: 0,
  chargedMinor: 0,
  chargesInMinor: 0,
  spentMinor: 70_000,
  leftMinor: 550_000,
  keepsCapital: false,
  capitalMinor: null,
  promisedMinor: 100_000,
  afterMinor: 450_000,
  ...overrides,
});

export const general = (overrides: Partial<FundRow> = {}): FundRow => ({
  id: GENERAL,
  name: 'General fund',
  code: '100',
  type: unrestricted,
  currency: 'GBP',
  spendBy: null,
  daysLeft: null,
  closedAt: null,
  figures: figures(1_000_000, 400_000, 100_000),
  receivedMinor: 0,
  left: null,
  undatedMinor: 0,
  ...overrides,
});

export const coast = (overrides: Partial<FundRow> = {}): FundRow => ({
  ...general(),
  id: COAST,
  name: 'Coast fund',
  code: null,
  type: restricted,
  spendBy: '2027-02-28',
  daysLeft: 68,
  figures: figures(200_000, 150_000, 80_000),
  ...overrides,
});

export const fundPage = (funds: FundRow[], total = funds.length) => ({
  period: period(),
  funds,
  total,
  page: 1,
  pageSize: 25,
  totals: [
    {
      currency: 'GBP',
      ...figures(1_200_000, 550_000, 180_000),
      undatedMinor: 0,
      receivedMinor: 0,
      left: null,
    },
  ],
});

export const settings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  types: [
    { ...unrestricted, description: 'Spend it on anything we are for.', archived: false },
    { ...restricted, description: '', archived: false },
  ],
  warnDays: 90,
  incomeFundId: null,
};

export const fund = (overrides: Partial<Fund> = {}): Fund => ({
  ...coast(),
  description: '',
  restriction: 'To help people on the coast get online.',
  donor: { id: id(40), name: 'Tideline Trust' },
  uses: ['grants'],
  programmes: [],
  spendFrom: null,
  keepsCapital: false,
  giftsToCapital: false,
  giftsToCapitalChangedOn: [],
  askDonor: false,
  createdAt: '2026-04-01T09:00:00.000Z',
  updatedAt: '2026-04-01T09:00:00.000Z',
  ...overrides,
});

/** What needs doing on the landing page: nothing, but for what is given. */
export const todo = (overrides: Partial<FundsOverview['todo']> = {}): FundsOverview['todo'] => ({
  awardsUnfunded: 0,
  awardsUneven: 0,
  fundsOver: 0,
  fundsShort: 0,
  fundsEnding: 0,
  fundsUnbudgeted: 0,
  movesWaiting: 0,
  chargesDue: 0,
  ...overrides,
});

export const balance = (overrides: Partial<AccountsFigureRow> = {}): AccountsFigureRow => ({
  id: id(60),
  asAt: '2026-11-30',
  amountMinor: 450_000,
  promisedMinor: 50_000,
  capitalMinor: null,
  leftOutMinor: 0,
  leftOut: 0,
  expectedMinor: 512_000,
  note: '',
  addedBy: 'Ada Example',
  addedAt: '2026-12-01T09:00:00.000Z',
  ...overrides,
});

export const balances = (
  figures: AccountsFigureRow[] = [],
  keepsCapital = false,
): AccountsFigures => ({ currency: 'GBP', figures, keepsCapital });

/** Investment income, to spend. */
export const entry = (overrides: Partial<EntryRow> = {}): EntryRow => ({
  id: id(61),
  kind: 'income',
  on: '2026-12-10',
  amountMinor: 120_000,
  onCapital: false,
  note: '',
  charge: null,
  otherFund: null,
  leftOut: false,
  addedBy: 'Ada Example',
  addedAt: '2026-12-10T09:00:00.000Z',
  ...overrides,
});

export const entries = (...some: EntryRow[]): EntryList => ({ currency: 'GBP', entries: some });

const baseRule: Omit<ChargeRule, 'funds'> = {
  id: RULE,
  name: 'Administration',
  currency: 'GBP',
  basis: 'held',
  rate: 150,
  amountMinor: null,
  measured: 'end',
  countsGiftAid: false,
  every: 'quarter',
  fromCapital: false,
  toFund: { id: GENERAL, name: 'General fund' },
  archived: false,
  updatedAt: '2026-04-01T09:00:00.000Z',
};

/** 1.5% a year of what is held, every three months, paid to the general fund. */
export const rule = (overrides: Partial<typeof baseRule> = {}): typeof baseRule => ({
  ...baseRule,
  ...overrides,
});

export const chargeRules = (overrides: Partial<ChargeRuleList> = {}): ChargeRuleList => ({
  rules: [{ ...rule(), funds: 1 }],
  funds: [
    { id: COAST, name: 'Coast fund', currency: 'GBP', latestFigure: '2026-03-31' },
    { id: GENERAL, name: 'General fund', currency: 'GBP', latestFigure: '2026-10-31' },
  ],
  currencies: ['GBP'],
  ...overrides,
});

/** A charge on the coast fund, from April 2026. */
export const fundCharge = (overrides: Partial<FundCharge> = {}): FundCharge => ({
  id: FUND_CHARGE,
  rule: rule(),
  startsOn: '2026-04-01',
  endsOn: null,
  ends: ['2026-12-31', '2027-03-31'],
  next: { from: '2026-10-01', to: '2026-12-31' },
  updatedAt: '2026-10-01T09:00:00.000Z',
  ...overrides,
});

export const fundCharges = (overrides: Partial<FundCharges> = {}): FundCharges => ({
  currency: 'GBP',
  charges: [],
  rules: [rule()],
  ...overrides,
});

/** What the coast fund is due to be charged for July to September. */
export const dueCharge = (overrides: Partial<DueCharge> = {}): DueCharge => ({
  fundChargeId: FUND_CHARGE,
  fund: { id: COAST, name: 'Coast fund' },
  currency: 'GBP',
  rule: rule(),
  from: '2026-07-01',
  to: '2026-09-30',
  baseMinor: 10_597_362,
  workedMinor: 39_740,
  givenBack: null,
  latestFigure: '2026-03-31',
  latestFigurePaidTo: null,
  ...overrides,
});

export const dueCharges = (...due: DueCharge[]): DueChargeList => ({ today: '2026-12-22', due });

export const donorViews = (overrides: Partial<DonorViews> = {}): DonorViews => ({
  views: [],
  funds: [{ id: COAST, name: 'Coast fund', donor: 'Tideline Trust', asked: true }],
  ...overrides,
});

/** The coast fund from April to December 2026. It adds up. */
export const statement = (overrides: Partial<Statement> = {}): Statement => ({
  fund: {
    id: COAST,
    name: 'Coast fund',
    restriction: 'To help people on the coast get online.',
    donor: 'Tideline Trust',
    keepsCapital: false,
  },
  currency: 'GBP',
  from: '2026-04-01',
  to: '2026-12-31',
  opening: { totalMinor: 500_000, capitalMinor: null },
  lines: [
    { kind: 'gift', totalMinor: 120_000, capitalMinor: null },
    { kind: 'spent', totalMinor: -70_000, capitalMinor: null },
    { kind: 'charge', totalMinor: -5_000, capitalMinor: null },
  ],
  closing: { totalMinor: 545_000, capitalMinor: null },
  differences: [],
  charges: [
    {
      on: '2026-10-05',
      name: 'Administration',
      from: '2026-07-01',
      to: '2026-09-30',
      amountMinor: 5_000,
    },
  ],
  awards: [
    {
      id: AWARD,
      name: 'Larkspur Community Hall',
      programme: 'Digital Inclusion Fund',
      awardedOn: '2026-07-01',
      awardMinor: 100_000,
      paidMinor: 70_000,
      toPayMinor: 30_000,
    },
  ],
  promisedMinor: 30_000,
  freeMinor: 515_000,
  ...overrides,
});

/** What a fund's page reads about its balances, entries and charges: none yet, and one rule to put it under. */
export const heldRecord = (fundId: string): Record<string, Handler> => ({
  [`GET /funds/${fundId}/accounts-figures`]: ok(balances()),
  [`GET /funds/${fundId}/entries`]: ok(entries()),
  [`GET /funds/${fundId}/charges`]: ok(fundCharges()),
});

const share = (row: FundRow, amountMinor: number) => ({
  fundId: row.id,
  fundName: row.name,
  amountMinor,
  warnings: [],
  reason: '',
});

export const award = (overrides: Partial<UseDetail> = {}): UseDetail => ({
  id: AWARD,
  name: 'Larkspur Community Hall',
  use: 'grants',
  programme: { id: id(50), title: 'Digital Inclusion Fund' },
  path: `/grants/${AWARD}`,
  currency: 'GBP',
  amountMinor: 500_000,
  allocatedMinor: 500_000,
  state: 'matched',
  closed: false,
  funds: [share(general(), 500_000)],
  undatedMinor: 0,
  updatedAt: '2026-12-01T09:00:00.000Z',
  payments: [
    {
      id: PAYMENT,
      on: '2027-01-15',
      amountMinor: 250_000,
      state: 'promised',
      own: false,
      updatedAt: '1970-01-01T00:00:00.000Z',
      funds: [share(general(), 250_000)],
    },
  ],
  ...overrides,
});

const place = (row: FundRow) => ({
  fundId: row.id,
  fundName: row.name,
  periodId: YEAR,
  periodName: '2026 to 2027',
});

export const move = (overrides: Partial<Move> = {}): Move => ({
  id: MOVE,
  from: place(general()),
  to: place(coast()),
  amountMinor: 300_000,
  currency: 'GBP',
  reason: 'The coast fund is short this year.',
  warnings: [],
  now: null,
  status: 'requested',
  approval: { approvals: 0, requiredApprovals: 1, canDecide: true, canWithdraw: false },
  requestedBy: 'Ada Example',
  createdAt: '2026-12-01T10:00:00.000Z',
  settledBy: null,
  settledAt: null,
  ...overrides,
});

describe('the stand-in for the API', () => {
  it('refuses a request no test expects', async () => {
    stubFetch({});
    await expect(fetch('/api/console/funds', { method: 'GET' })).rejects.toThrow(
      'Unexpected request: GET /funds',
    );
  });
});
