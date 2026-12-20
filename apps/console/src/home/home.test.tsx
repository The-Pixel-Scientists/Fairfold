// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { SESSION, ids, ok } from '../programme/fixtures.ts';

setUpConsoleTests();

const totals = (grants: number, change: Record<string, number> = {}) => ({
  currency: 'GBP',
  missingRates: [],
  totals: {
    grants,
    live: grants,
    awardedMinor: 6_500_000,
    paidMinor: 2_925_000,
    remainingMinor: 3_575_000,
    dueSoonMinor: 2_570_000,
    reportsLate: 3,
    ...change,
  },
  grants: [],
  page: 1,
  pages: 1,
  programmes: [{ id: ids.programme, title: 'Community Fund' }],
  fields: [],
});

const ladder = {
  reports: [],
  counts: { escalate: 1, overdue: 2, due_soon: 0, to_review: 1, upcoming: 4, accepted: 0 },
};

describe('the console home', () => {
  it('puts what is waiting for the member first, most urgent first, each linked to its list', async () => {
    stubApi({
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/progress-reports': ok(ladder),
      'GET /console/grants?status=to_release': ok(totals(2)),
      'GET /console/grants': ok(totals(8, { live: 7 })),
      'GET /console/grants?status=live&officer=me': ok(totals(3)),
      'GET /console/grants?status=live&officer=me&late=yes': ok(totals(1)),
    });
    openConsole('/northfield/');

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('3 progress reports are late');
    expect(titles[0]).toContain('1 of them should be escalated.');
    expect(titles[1]).toContain('1 progress report to review');
    expect(titles[2]).toContain('2 award decisions not sent');
    expect(titles).toHaveLength(3);
    expect(waiting.getByRole('link', { name: 'Chase them' }).getAttribute('href')).toBe(
      '/northfield/progress-reports?step=overdue',
    );
    expect(waiting.getByRole('link', { name: 'Release them' }).getAttribute('href')).toBe(
      '/northfield/grants?status=to_release',
    );

    const figures = screen.getByRole('group', { name: 'Grants at a glance' });
    expect(figures.textContent).toContain('Live grants78 awarded in all');
    expect(figures.textContent).toContain('Paid£29,25045% of the total awarded');
    expect(screen.getByRole('link', { name: '3 live grants' }).getAttribute('href')).toBe(
      '/northfield/grants?officer=me&status=live',
    );
    expect(screen.getByRole('link', { name: '1 has a late report' })).toBeTruthy();
  });

  it('says when nothing is waiting, and leaves out a part it cannot read', async () => {
    stubApi({
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/progress-reports': problem(500, 'Down.'),
      'GET /console/grants?status=to_release': ok(totals(0)),
      'GET /console/grants': problem(500, 'Down.'),
      'GET /console/grants?status=live&officer=me': ok(totals(0)),
      'GET /console/grants?status=live&officer=me&late=yes': ok(totals(0)),
    });
    openConsole('/northfield/');

    expect(await screen.findByText('Nothing is waiting for you')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Grants at a glance' })).toBeNull();
    // The menu lists every page, so Home does not list them again (#246).
    expect(screen.queryByRole('region', { name: 'Go to' })).toBeNull();
  });

  it('tells a due diligence officer which checks have expired or are running out', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['due_diligence_officer'], modules: ['assure'] })),
      'GET /console/checks': ok({
        checks: [],
        counts: { in_progress: 0, complete: 9, expiring: 2, expired: 1 },
        truncated: false,
      }),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('1 due diligence check has expired');
    expect(titles[1]).toContain('2 due diligence checks expire soon');
    expect(titles).toHaveLength(2);
    expect(waiting.getByRole('link', { name: 'Check again' }).getAttribute('href')).toBe(
      '/northfield/assure/checks?status=expired',
    );
  });

  it('shows a reviewer only their own reviews, and asks for nothing else', async () => {
    const sent = stubApi({
      [SESSION]: ok(consoleSession({ roles: ['reviewer'] })),
      'GET /console/reviews': ok({ reviews: [] }),
    });
    openConsole('/northfield/');

    expect(await screen.findByText('Nothing is waiting for you')).toBeTruthy();
    const asked = new Set(
      sent.map(({ key }) => key).filter((key) => key.startsWith('GET /console')),
    );
    expect([...asked]).toEqual(['GET /console/reviews']);
  });
});
