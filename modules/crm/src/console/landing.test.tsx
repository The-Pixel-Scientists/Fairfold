// SPDX-License-Identifier: AGPL-3.0-or-later

import type { RouteDefinition } from '@pixel-scientists/ui';
import { Router, SessionProvider } from '@pixel-scientists/ui';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { session, stubFetch } from './harness.test.tsx';
import { crmConsoleRoutes } from './index.ts';
import Landing from './Landing.tsx';

const routes: readonly RouteDefinition[] = [
  { path: '/crm', title: 'Records', component: Landing },
  ...crmConsoleRoutes,
];

function openAs(permissions: string[]): void {
  window.history.replaceState(null, '', '/crm');
  const signedIn = { ...session([]), permissions };
  render(
    <SessionProvider load={() => Promise.resolve(signedIn)} signOut={() => Promise.resolve()}>
      <Router routes={routes} />
    </SessionProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('crm landing', () => {
  it('sends a member who looks after email logging, and may not read records, on to email logging', async () => {
    stubFetch({ 'GET /console/crm/mail-log': { status: 200, body: { configured: false } } });
    openAs(['crm.mail_log.manage']);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/crm/email-logging');
    });
    // The page itself opens for them: it asks for its own permission, not for reading records.
    expect(await screen.findByRole('heading', { level: 1, name: 'Email logging' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: 'Page not found' })).toBeNull();
    // It is the only page they may use, so there is nowhere else to offer.
    expect(screen.queryByRole('navigation', { name: 'Records sections' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Records' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Lists' })).toBeNull();
  });

  it('shows the not found page, and sends nothing, to a member with neither', async () => {
    const sent = stubFetch({});
    openAs(['crm.records.export']);
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
    expect(window.location.pathname).toBe('/crm');
    expect(sent).toEqual([]);
  });

  it('opens on the figures, the records you opened last and your own lists and segments (#243)', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    stubFetch({
      'GET /console/crm/overview': {
        status: 200,
        body: {
          organisations: 1204,
          people: 3388,
          recentlyOpened: [
            {
              id: id(1),
              kind: 'organisation',
              label: 'Larkspur Lunch Club',
              openedAt: '2026-12-19T10:00:00Z',
            },
            { id: id(2), kind: 'person', label: 'Ada Byron', openedAt: '2026-12-18T10:00:00Z' },
          ],
          recentlyChanged: [
            { id: id(3), name: 'Harbour Trust', changedAt: '2026-12-19T09:00:00Z' },
          ],
          myLists: [
            { id: id(4), name: 'Winter round contacts', updatedAt: '2026-12-01T09:00:00Z' },
          ],
          mySegments: [],
        },
      },
      'GET /console/organisation-change-requests?state=pending': {
        status: 200,
        body: { requests: [], pending: 3 },
      },
    });
    openAs(['crm.records.read', 'party.records.read']);

    const glance = await screen.findByRole('group', { name: 'Records at a glance' });
    expect(glance.textContent).toContain('Organisations1,204');
    expect(glance.textContent).toContain('People3,388');
    expect(glance.textContent).toContain('Organisation changes waiting3Review the changes');

    const opened = screen.getByRole('region', { name: 'You opened recently' });
    expect(
      within(opened).getByRole('link', { name: 'Larkspur Lunch Club' }).getAttribute('href'),
    ).toBe(`/crm/organisations/${id(1)}`);
    expect(within(opened).getByRole('link', { name: 'Ada Byron' }).getAttribute('href')).toBe(
      `/crm/people/${id(2)}`,
    );
    expect(
      within(screen.getByRole('region', { name: 'Organisations changed recently' })).getByRole(
        'link',
        {
          name: 'Harbour Trust',
        },
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Your lists' })).getByRole('link', {
        name: 'Winter round contacts',
      }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Your segments' })).getByText(
        'Segments you make will show here.',
      ),
    ).toBeTruthy();
  });
});
