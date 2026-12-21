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
      'GET /console/grant-years': ok({
        currency: 'GBP',
        missingRates: [],
        years: [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((year) => ({
          year,
          awarded: year - 2018,
          awardedMinor: (year - 2018) * 1_000_000,
          paidMinor: (year - 2019) * 900_000,
        })),
      }),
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

    // The last five years of money in and out, under the totals (#281).
    const years = within(
      await screen.findByRole('region', { name: 'Awarded and paid in recent years' }),
    );
    expect(years.getByRole('heading', { level: 3 })).toBeTruthy();
    expect(years.getByText('In 2026 you awarded £80,000 and paid £63,000.')).toBeTruthy();
    const chart = years.getByRole('img').getAttribute('aria-label') ?? '';
    expect(chart).toContain('Paired bars for 5 years.');
    expect(chart).toContain('2022: £40,000 awarded, £27,000 paid');
    expect(chart).not.toContain('2021');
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

  it('tells an administrator about rights requests, breaches, assessments and meetings', async () => {
    stubApi({
      [SESSION]: ok(
        consoleSession({ roles: ['tenant_admin'], modules: ['privacy', 'governance'] }),
      ),
      'GET /console/privacy-overview/requests': ok({
        open: 4,
        overdue: 1,
        dueThisWeek: 2,
        dueThisMonth: 1,
        dueLater: 0,
        paused: 0,
        closedLast90Days: 3,
        soonest: [],
      }),
      'GET /console/privacy-overview/breaches': ok({
        steps: { assess: 1, tell_ico: 0, tell_people: 0, done: 2 },
        clockRunning: [
          {
            id: ids.round,
            becameAwareAt: '2026-12-19T10:00:00.000Z',
            step: 'assess',
            hoursRemaining: 20,
          },
        ],
      }),
      'GET /console/privacy-overview/dpias': ok({
        statuses: { draft: 1, in_review: 0, signed_off: 3, review_due: 1 },
        reviews: [],
      }),
      'GET /console/governance-overview': ok({
        today: '2026-12-20',
        upcoming: [],
        unfinished: [
          {
            id: ids.programme,
            boardId: ids.round,
            boardName: 'Board of trustees',
            title: 'Autumn board',
            heldOn: '2026-11-04',
            status: 'held',
            decisionCount: 2,
          },
        ],
        unfinishedCount: 2,
        meetingsThisYear: 6,
        decisionsThisYear: 7,
        delegationsEnding: [],
      }),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('1 rights request is overdue');
    expect(titles[1]).toContain('1 breach may need reporting to the ICO');
    expect(titles[1]).toContain('the first has 20 hours left of its 72');
    expect(titles[2]).toContain('2 rights requests are due this week');
    expect(titles[3]).toContain('1 impact assessment is due for review');
    expect(titles[4]).toContain('2 meetings to finish');
    expect(titles[4]).toContain('The oldest was on 4 November 2026.');
    // One breach opens on itself.
    expect(waiting.getByRole('link', { name: 'Act on them' }).getAttribute('href')).toBe(
      `/northfield/privacy?view=breach&id=${ids.round}`,
    );
    expect(waiting.getByRole('link', { name: 'Finish them' }).getAttribute('href')).toBe(
      '/northfield/governance',
    );
    // The administrator may not read applications, so the page does not promise grants.
    expect(screen.getByText('What is waiting for you at Northfield Foundation.')).toBeTruthy();
  });

  it('gives someone who reads reports their dashboards, latest changed first', async () => {
    const dashboard = (n: number, updatedAt: string) => ({
      id: `5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8${String(n)}`,
      name: `Dashboard ${String(n)}`,
      description: n === 2 ? 'What we funded this year.' : null,
      sharedWith: 'everyone',
      teamId: null,
      teamName: null,
      mine: false,
      updatedAt,
      tiles: n,
    });
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['analyst'], modules: ['insight'] })),
      'GET /console/dashboards': ok({
        dashboards: [
          dashboard(1, '2026-10-01T10:00:00.000Z'),
          dashboard(2, '2026-12-01T10:00:00.000Z'),
          dashboard(3, '2026-11-01T10:00:00.000Z'),
          dashboard(4, '2026-09-01T10:00:00.000Z'),
          dashboard(5, '2026-08-01T10:00:00.000Z'),
        ],
      }),
    });
    openConsole('/northfield/');

    const section = within(await screen.findByRole('region', { name: 'Dashboards' }));
    const names = section.getAllByRole('listitem').map((item) => item.textContent);
    expect(names).toEqual([
      'Dashboard 2What we funded this year.2 reports',
      'Dashboard 3' + '3 reports',
      'Dashboard 1' + '1 report',
      'Dashboard 4' + '4 reports',
    ]);
    expect(section.getByRole('link', { name: 'Dashboard 2' }).getAttribute('href')).toBe(
      '/northfield/insight?view=dashboard&id=5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c82',
    );
    expect(section.getByRole('link', { name: 'See all 5 dashboards' })).toBeTruthy();
    // Nothing waits, and the page does not list grant work the analyst never does.
    expect(screen.getByText('Nothing in the tools you use needs you today.')).toBeTruthy();
  });
});
