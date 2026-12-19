// SPDX-License-Identifier: AGPL-3.0-or-later

import type { RouteDefinition } from '@pixel-scientists/ui';
import { Router, SessionProvider } from '@pixel-scientists/ui';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
    // Only the pages they may use are offered.
    expect(screen.getByRole('link', { name: 'Email logging' })).toBeTruthy();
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
});
