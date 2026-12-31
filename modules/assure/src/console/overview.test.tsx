// SPDX-License-Identifier: AGPL-3.0-or-later

import { addDays, todayIn } from '@pixel-scientists/domain/platform';
import type { RouteDefinition } from '@pixel-scientists/ui';
import { Router, SessionProvider } from '@pixel-scientists/ui';
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, session } from './harness.test.tsx';
import { assureConsoleRoutes } from './index.ts';
import OverviewPage from './OverviewPage.tsx';

const routes: readonly RouteDefinition[] = [
  { path: '/assure', title: 'Due diligence', component: OverviewPage },
  ...assureConsoleRoutes,
];

const visit = (n: number, visitedOn: string, name: string) => ({
  id: id(n),
  organisationId: id(100 + n),
  organisationName: name,
  applicationId: null,
  visitedOn,
  planned: true,
  type: 'in_person',
  openFollowUps: 0,
});

const match = (n: number) => ({
  id: id(n),
  runId: id(50),
  partyId: id(51),
  subjectPartyId: id(51),
  nameSource: 'party',
  entryKind: 'individual',
  similarity: 0.92,
  status: 'open',
  raisedAt: '2026-12-01T10:00:00.000Z',
});

/** Answers by path and, for visits, by whether the dates asked for are ahead or behind. */
function stub(permissions: string[]) {
  const today = todayIn('Europe/London');
  const sent: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const address = new URL(url, 'https://console.test');
      const path = address.pathname.replace(/^\/api/, '');
      sent.push(path);
      const body =
        path === '/console/screening-matches'
          ? { matches: [match(1), match(2)], nextCursor: 'more' }
          : path === '/console/checks'
            ? {
                checks: [
                  {
                    applicationId: id(10),
                    organisationId: id(11),
                    organisationName: 'Harbour Trust',
                    checklistId: id(12),
                    checklistName: 'Safeguarding',
                    status: 'expiring',
                    savedAt: '2026-01-01T00:00:00.000Z',
                    completedAt: '2026-01-02T00:00:00.000Z',
                    concerns: { no: 0, ranOut: 0 },
                    expiresOn: addDays(todayIn('Europe/London'), 20),
                    rating: null,
                  },
                ],
                counts: { in_progress: 4, complete: 9, expiring: 1, expired: 2 },
                truncated: false,
              }
            : path === '/console/visits'
              ? (address.searchParams.get('from') ?? '') >= today
                ? {
                    visits: [
                      visit(21, addDays(todayIn('Europe/London'), 30), 'Later Lunch Club'),
                      visit(20, addDays(todayIn('Europe/London'), 7), 'Riverside Lunch Club'),
                    ],
                    nextCursor: null,
                  }
                : {
                    visits: [
                      visit(22, addDays(todayIn('Europe/London'), -5), 'Moorland Men’s Shed'),
                    ],
                    nextCursor: null,
                  }
              : undefined;
      if (body === undefined) return Promise.reject(new Error(`Unexpected request: ${path}`));
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
  window.history.replaceState(null, '', '/assure');
  render(
    <SessionProvider
      load={() => Promise.resolve(session(permissions))}
      signOut={() => Promise.resolve()}
    >
      <Router routes={routes} />
    </SessionProvider>,
  );
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('due diligence overview (#243)', () => {
  it('leads with what waits across screening, checks and visits, and the next visits', async () => {
    stub(['assure.screening.read', 'assure.checklists.complete', 'assure.visits.manage']);

    const glance = await screen.findByRole('group', { name: 'Due diligence at a glance' });
    expect(glance.textContent).toContain('Possible matches to review2+Review them');
    expect(glance.textContent).toContain('Checks in progress4');
    expect(glance.textContent).toContain('Checks running out32 already run out');
    expect(glance.textContent).toContain('Next visit');
    expect(glance.textContent).toContain('Riverside Lunch Club');

    const next = screen.getByRole('table', { name: 'Next visits, one row for each visit' });
    const rows = within(next).getAllByRole('row').slice(1);
    expect(rows[0]?.textContent).toContain('Riverside Lunch Club');
    expect(rows[0]?.textContent).toContain('In 7 days');
    expect(rows[1]?.textContent).toContain('Later Lunch Club');

    const unwritten = screen.getByRole('table', {
      name: 'Visits to write up, one row for each visit',
    });
    expect(within(unwritten).getByRole('link', { name: 'Moorland Men’s Shed' })).toBeTruthy();
    const checks = screen.getByRole('table', {
      name: 'Checks running out soon, one row for each check',
    });
    expect(within(checks).getByRole('link', { name: 'Harbour Trust' }).getAttribute('href')).toBe(
      `/assure/applications/${id(10)}`,
    );
    expect(
      within(screen.getByRole('navigation', { name: 'Due diligence sections' }))
        .getByRole('link', { name: 'Overview' })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('asks only for what the member may see', async () => {
    const sent = stub(['assure.visits.manage']);
    expect(
      await screen.findByRole('table', { name: 'Next visits, one row for each visit' }),
    ).toBeTruthy();
    expect(screen.queryByText('Possible matches to review')).toBeNull();
    expect(new Set(sent)).toEqual(new Set(['/console/visits']));
  });
});
