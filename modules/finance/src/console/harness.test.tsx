// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers: the funder's session, the Payments pages and a stand-in for
// the API that records every request, so nothing unexpected is sent.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { Router, SessionProvider } from '@pixel-scientists/ui';
import type { RouteDefinition, SessionData } from '@pixel-scientists/ui';
import { configure, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import PaymentsPage, { financeConsoleRoutes } from './index.ts';
import { PAYMENTS_PATH } from './paths.ts';

/** Each page loads its code when first opened, which a busy machine can slow past a second. */
configure({ asyncUtilTimeout: 5000 });

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The membership of the member reading. */
export const ME = id(900);

const northfield = { id: ME, tenant: { slug: 'northfield', name: 'Northfield Foundation' } };

export function session(permissions: string[]): SessionData & { modules: string[] } {
  return {
    mfa: 'complete',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { email: 'ada@example.org' },
    permissions: ['finance.payments.read', 'finance.payees.read', ...permissions],
    activeMembership: northfield,
    memberships: [northfield],
    modules: ['finance'],
  };
}

const routes: readonly RouteDefinition[] = [
  { path: PAYMENTS_PATH, title: 'Payments', component: PaymentsPage },
  ...financeConsoleRoutes,
];

/** `openedAt` is when the copy that a save was made from was last changed, as the save says. */
export type Handler = (
  body: unknown,
  openedAt: string | null,
) => { status: number; body?: unknown };
export interface Sent {
  key: string;
  body: unknown;
}

/** Answers fetch for the keys given and records every request. */
export function stubFetch(handlers: Record<string, Handler | { status: number; body?: unknown }>) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      const key = `${init.method ?? 'GET'} ${url.replace(/^\/api\/console\/payments/, '')}`;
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
  return sent;
}

/** Refuses the first save because somebody has saved since (ADR 0089), and gives each the time it was sent. */
export function refusedOnce(openedAt: (string | null)[], answer: unknown): Handler {
  return (_body, at) => {
    openedAt.push(at);
    return openedAt.length === 1
      ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } }
      : { status: 200, body: answer };
  };
}

export function open(path: string, signedIn: SessionData): void {
  window.history.replaceState(null, '', path);
  render(
    <SessionProvider load={() => Promise.resolve(signedIn)} signOut={() => Promise.resolve()}>
      <Router routes={routes} />
    </SessionProvider>,
  );
}

export const PAYEE = id(1);
export const RUN = id(20);

export const request = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: id(n),
  payeePartyId: PAYEE,
  payeeName: 'Riverside Trust',
  amountMinor: 250_000,
  currency: 'GBP',
  base: { amountMinor: 250_000, currency: 'GBP', rate: null },
  dueOn: '2027-02-26',
  source: { module: 'grants', kind: 'award_payment', id: id(n + 100) },
  status: 'waiting',
  runId: null,
  paidOn: null,
  payable: true,
  requestedAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

export const run = (overrides: Record<string, unknown> = {}) => ({
  id: RUN,
  status: 'draft',
  createdBy: ME,
  createdAt: '2026-12-01T10:00:00.000Z',
  itemCount: 1,
  totalMinor: 250_000,
  currency: 'GBP',
  releasedAt: null,
  releaseCount: 0,
  paidOn: null,
  items: [
    {
      requestId: id(10),
      payeePartyId: PAYEE,
      payeeName: 'Riverside Trust',
      accountLast4: '5678',
      amountMinor: 250_000,
      dueOn: '2027-02-26',
      reference: 'FF0000000000',
      newAccount: true,
      sameDetailsElsewhere: false,
      source: { module: 'grants', kind: 'award_payment', id: id(110) },
    },
  ],
  approval: null,
  releaseProblem: 'approval_needed',
  fileSha256: null,
  people: { madeBy: 'Ann Example', approvedBy: [], releasedBy: null, paidBy: null },
  ...overrides,
});

export const approval = (overrides: Record<string, unknown> = {}) => ({
  requestId: id(30),
  status: 'pending',
  approvals: 0,
  requiredApprovals: 2,
  canDecide: true,
  needsAuthority: false,
  ...overrides,
});

export const version = (overrides: Record<string, unknown> = {}) => ({
  id: id(40),
  payeePartyId: PAYEE,
  accountLast4: '5678',
  status: 'proposed',
  kind: 'uk',
  country: 'GB',
  bic: null,
  copResult: 'not_checked',
  proposedBy: id(901),
  proposedAt: '2026-12-01T10:00:00.000Z',
  approvedAt: null,
  activeFrom: null,
  closeReason: null,
  verifiedBy: [],
  sameDetailsElsewhere: false,
  approval: approval({ requiredApprovals: 1 }),
  ...overrides,
});

describe('the payments test helpers', () => {
  it('make ids the API accepts', () => {
    expect(id(7)).toBe('00000000-0000-4000-8000-000000000007');
  });
});
