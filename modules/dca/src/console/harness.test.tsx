// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers: the member's session, Activities' pages and a stand-in for
// the API that records every request, so nothing unexpected is sent.

import { Router, SessionProvider } from '@pixel-scientists/ui';
import type { RouteDefinition, SessionData } from '@pixel-scientists/ui';
import { configure, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  shippedDcaSettings,
  type Contract,
  type DcaChoices,
  type SavedDcaSettings,
  type Project,
  type Purchase,
} from '../contracts/index.ts';
import Landing, { dcaConsoleRoutes } from './index.ts';
import { ACTIVITIES_PATH } from './paths.ts';

/** Each page loads its code when first opened, which a busy machine can slow past a second. */
configure({ asyncUtilTimeout: 5000 });

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const northfield = { id: id(900), tenant: { slug: 'northfield', name: 'Northfield Foundation' } };

export function session(...permissions: string[]): SessionData & { modules: string[] } {
  return {
    mfa: 'complete',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { email: 'ada@example.org' },
    permissions: ['dca.records.read', ...permissions],
    activeMembership: northfield,
    memberships: [northfield],
    modules: ['dca'],
  };
}

export const manager = session('dca.projects.manage', 'dca.buying.manage');

const routes: readonly RouteDefinition[] = [
  { path: ACTIVITIES_PATH, title: 'Activities', component: Landing },
  ...dcaConsoleRoutes,
];

interface Reply {
  status: number;
  body?: unknown;
}
type Handler = Reply | ((body: unknown) => Reply);

/** Answers fetch for the keys given, such as `GET /projects`, and records every request. */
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

export const PROJECT = id(1);
export const PURCHASE = id(20);
export const CONTRACT = id(30);
export const BRIGHT = { id: id(40), name: 'Bright Print' };
export const SWIFT = { id: id(41), name: 'Swift Signs' };

export const figures = (budget: number | null, spent = 0, promised = 0) => ({
  budgetMinor: budget,
  spentMinor: spent,
  promisedMinor: promised,
  leftMinor: budget === null ? null : budget - spent - promised,
});

const services = { key: 'services', label: 'Services and consultants' };
const staff = { key: 'staff', label: 'Staff time' };
const online = { key: 'online', label: 'Getting people online' };
const ada = { membershipId: id(50), name: 'Ada Morgan' };

export const settings: SavedDcaSettings = {
  updatedAt: '2026-12-01T09:00:00.000Z',
  ...shippedDcaSettings,
  words: {
    ...shippedDcaSettings.words,
    activities: [{ ...online, description: 'Devices and patient help.', archived: false }],
  },
};

export const choices: DcaChoices = {
  staff: [ada],
  currencies: ['GBP'],
  frameworks: [],
  programmes: [],
  nextReference: 'P-008',
  payments: true,
  funds: false,
};

export const project = (change: Partial<Project> = {}): Project => ({
  id: PROJECT,
  reference: 'P-007',
  name: 'Harbour hub',
  kind: { key: 'delivery', label: 'Service or programme' },
  stage: { key: 'running', label: 'Running', phase: 'during' },
  activity: online,
  lead: ada,
  startsOn: '2026-04-01',
  endsOn: null,
  currency: 'GBP',
  figures: figures(1_000_000, 400_000, 250_000),
  next: { name: 'First course ends', dueOn: '2026-11-30', late: true },
  milestonesLate: 1,
  closedAt: null,
  summary: 'A drop-in hub on the harbour.',
  closeNote: '',
  frameworks: [],
  frameworkIds: [],
  milestones: [
    {
      id: id(2),
      name: 'Hub opens',
      dueOn: '2026-05-01',
      doneOn: '2026-05-03',
      note: '',
      late: false,
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
    {
      id: id(3),
      name: 'First course ends',
      dueOn: '2026-11-30',
      doneOn: null,
      note: '',
      late: true,
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
  ],
  team: [
    {
      id: id(4),
      member: ada,
      role: { key: 'delivery', label: 'Delivery' },
      fromOn: null,
      toOn: null,
    },
  ],
  partners: [],
  budget: [
    { id: id(5), category: staff, description: 'Two part-time staff', amountMinor: 1_000_000 },
  ],
  budgetSetAt: '2026-04-01T09:00:00.000Z',
  categories: [
    { category: staff, figures: figures(1_000_000, 400_000) },
    { category: services, figures: figures(null, 0, 250_000) },
  ],
  months: [{ month: '2026-06', spentMinor: 400_000, promisedMinor: 0 }],
  documents: [],
  counts: { purchases: 0, contracts: 0, costs: 0, support: 0 },
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-06-01T09:00:00.000Z',
  ...change,
});

const place = { id: PROJECT, reference: 'P-007', name: 'Harbour hub', closed: false };

export const purchase = (change: Partial<Purchase> = {}): Purchase => ({
  id: PURCHASE,
  project: place,
  title: 'Printed guides',
  category: services,
  currency: 'GBP',
  estimateMinor: 300_000,
  neededBy: null,
  state: 'ready',
  quotes: 2,
  quotesWanted: 2,
  supplier: null,
  amountMinor: null,
  createdAt: '2026-06-01T09:00:00.000Z',
  need: '',
  rule: { fromMinor: 100_000, quotes: 2, approval: true, note: 'Ask someone local.' },
  quoteList: [
    {
      id: id(21),
      supplier: BRIGHT,
      amountMinor: 250_000,
      receivedOn: '2026-06-02',
      validUntil: null,
      note: '',
      warnings: [],
    },
    {
      id: id(22),
      supplier: SWIFT,
      amountMinor: 290_000,
      receivedOn: '2026-06-03',
      validUntil: null,
      note: '',
      warnings: ['not_cheapest'],
    },
  ],
  approvals: [],
  contract: null,
  cancelReason: '',
  documents: [],
  updatedAt: '2026-06-01T09:00:00.000Z',
  ...change,
});

export const contract = (change: Partial<Contract> = {}): Contract => ({
  id: CONTRACT,
  reference: 'C-003',
  title: 'Printing the guides',
  supplier: BRIGHT,
  project: place,
  category: services,
  currency: 'GBP',
  valueMinor: 250_000,
  paidMinor: 100_000,
  startsOn: '2026-06-10',
  endsOn: '2027-03-31',
  noticeBy: null,
  renews: false,
  state: 'running',
  nextPayment: { dueOn: '2026-12-01', amountMinor: 150_000, late: false },
  purchase: null,
  signedOn: null,
  noticeDays: null,
  warnings: [],
  reason: '',
  endedOn: null,
  endNote: '',
  payments: [
    {
      id: id(31),
      description: 'On signing',
      dueOn: '2026-06-10',
      amountMinor: 100_000,
      state: 'paid',
      paidOn: '2026-06-12',
      reference: 'BACS-9',
      late: false,
      cameBackOn: null,
      byHand: true,
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
    {
      id: id(32),
      description: '',
      dueOn: '2026-12-01',
      amountMinor: 150_000,
      state: 'planned',
      paidOn: null,
      reference: null,
      late: false,
      cameBackOn: null,
      byHand: false,
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
  ],
  unplannedMinor: 0,
  viaPayments: true,
  documents: [],
  createdAt: '2026-06-09T09:00:00.000Z',
  updatedAt: '2026-06-01T09:00:00.000Z',
  ...change,
});

export const formReads = {
  'GET /activity-settings': ok(settings),
  'GET /activity-choices': ok(choices),
  'GET /project-choices': ok({
    projects: [{ id: PROJECT, reference: 'P-007', name: 'Harbour hub', currency: 'GBP' }],
  }),
};

describe('the test helpers', () => {
  it('refuse a request no test expected', async () => {
    stubFetch({});
    await expect(fetch('/api/console/projects', { method: 'GET' })).rejects.toThrow(
      'Unexpected request: GET /projects',
    );
  });
});
