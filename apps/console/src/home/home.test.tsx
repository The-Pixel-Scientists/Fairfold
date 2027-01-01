// SPDX-License-Identifier: AGPL-3.0-or-later

import { todayIn } from '@pixel-scientists/domain/platform';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { summary as review } from '../assessment/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { SESSION, ids, ok } from '../programme/fixtures.ts';
import { visitWindow } from './home.ts';

setUpConsoleTests();

interface Overview {
  grants?: number;
  live?: number;
  unreleased?: number;
  mine?: { live: number; late: number };
  years?: {
    year: number;
    name: string;
    awarded: number;
    awardedMinor: number;
    paidMinor: number;
  }[];
}

/** Home's grant figures, as GET /console/grant-overview gives them (#294). */
const overview = ({
  grants = 8,
  live = grants,
  unreleased = 0,
  mine = { live: 0, late: 0 },
  years = [],
}: Overview = {}) => ({
  currency: 'GBP',
  missingRates: [],
  totals: {
    grants,
    live,
    awardedMinor: 6_500_000,
    paidMinor: 2_925_000,
    remainingMinor: 3_575_000,
    dueSoonMinor: 2_570_000,
    reportsLate: 3,
  },
  unreleased,
  mine,
  years,
});

const ladder = {
  reports: [],
  counts: { escalate: 1, overdue: 2, due_soon: 0, to_review: 1, upcoming: 4, accepted: 0 },
};

/** The messages waiting, by how many conversations have some and how many are the member's. */
const messages = (all: number, mine = 0) =>
  ok({ conversations: [], counts: { all, mine }, page: 1, pages: 1 });

/** Nothing given to the member on any record and nobody waiting to hear, which most of them are asked about. */
const noTasks = {
  'GET /console/waiting-conversations': messages(0),
  'GET /console/tasks/mine': ok({
    tasks: [],
    counts: { open: 0, overdue: 0, dueThisWeek: 0, noDate: 0 },
  }),
};

describe('the console home', () => {
  it('asks for backup codes while there are none, and leaves alone anyone who has some or can make none (#1203)', async () => {
    const CODES = 'GET /auth/backup-codes';
    const asks = 'You have no backup codes';
    const open = async (body: unknown) => {
      const sent = stubApi({ [SESSION]: ok(consoleSession()), [CODES]: ok(body) });
      const { unmount } = openConsole('/northfield/');
      await expect.poll(() => sent.some(({ key }) => key === CODES)).toBe(true);
      return unmount;
    };

    for (const body of [{ remaining: 4 }, { remaining: 0, noAuthenticator: true }]) {
      const unmount = await open(body);
      await screen.findByRole('heading', { level: 1, name: 'Home' });
      expect(screen.queryByText(asks)).toBeNull();
      unmount();
    }

    await open({ remaining: 0 });
    expect(await screen.findByText(asks)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Get backup codes' }).getAttribute('href')).toBe(
      '/northfield/account/security',
    );
  });

  it('puts what is waiting for the member first, most urgent first, each linked to its list', async () => {
    stubApi({
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/progress-reports': ok(ladder),
      'GET /console/grant-overview': ok(
        overview({
          grants: 8,
          live: 7,
          unreleased: 2,
          mine: { live: 3, late: 1 },
          years: [2020, 2021, 2022, 2023, 2024, 2025, 2026].map((year) => ({
            year,
            name: `${String(year)}/${String(year - 1999)}`,
            awarded: year - 2018,
            awardedMinor: (year - 2018) * 1_000_000,
            paidMinor: (year - 2019) * 900_000,
          })),
        }),
      ),
    });
    openConsole('/northfield/');

    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('1 progress report is very late and should be escalated');
    expect(titles[1]).toContain('2 progress reports are late');
    expect(titles[2]).toContain('1 progress report to review');
    expect(titles[3]).toContain('2 award decisions not sent');
    expect(titles).toHaveLength(4);
    // Each link is named with its row's title, so a list of links does not read "Chase them" alone.
    expect(
      waiting
        .getByRole('link', { name: 'Chase them: 2 progress reports are late' })
        .getAttribute('href'),
    ).toBe('/northfield/progress-reports?step=overdue');
    // The ones to escalate are a list of their own, which that link leaves out (#1160).
    expect(waiting.getByRole('link', { name: /should be escalated$/ }).getAttribute('href')).toBe(
      '/northfield/progress-reports?step=escalate',
    );
    expect(waiting.getByRole('link', { name: /^Release them: / }).getAttribute('href')).toBe(
      '/northfield/grants?status=to_release',
    );

    const figures = screen.getByRole('group', { name: 'Grants at a glance' });
    expect(figures.textContent).toContain('Live grants78 awarded in all');
    // Nothing waits to be released, so nothing is said about it (#955).
    expect(figures.textContent).not.toContain('not yet released');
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
    expect(years.getByText('In 2026/27 you awarded £80,000 and paid £63,000.')).toBeTruthy();
    const chart = years.getByRole('img').getAttribute('aria-label') ?? '';
    expect(chart).toContain('Paired bars for 5 years.');
    expect(chart).toContain('2022/23: £40,000 awarded, £27,000 paid');
    expect(chart).not.toContain('2021/22');
  });

  it('counts the changes agents proposed that the member may decide on', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'connect'] })),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/agent-proposals/overview': ok({
        waiting: 4,
        endingSoon: 2,
        oldestWaitingAt: '2026-11-01T09:00:00.000Z',
        medianHours: null,
        months: [],
        agents: [],
      }),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const [item] = waiting.getAllByRole('listitem');
    expect(item?.textContent).toContain('4 changes agents proposed');
    expect(item?.textContent).toContain('and 2 run out within 3 days.');
    expect(waiting.getByRole('link', { name: /^Decide on them: / }).getAttribute('href')).toBe(
      '/northfield/integrations/proposals',
    );
  });

  it('says when nothing is waiting', async () => {
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/progress-reports': problem(403, 'Not yours.'),
      'GET /console/grant-overview': ok(overview()),
    });
    openConsole('/northfield/');

    expect(await screen.findByText('Nothing is waiting for you')).toBeTruthy();
    expect(screen.queryByText(/^We could not/)).toBeNull();
    // The menu lists every page, so Home does not list them again (#246).
    expect(screen.queryByRole('region', { name: 'Go to' })).toBeNull();
  });

  it('writes its totals to the penny, as the Grants register does', async () => {
    const totals = {
      ...overview().totals,
      awardedMinor: 476_680_050,
      unreleasedMinor: 1_200_000,
      paidMinor: 456_345_000,
      remainingMinor: 20_335_050,
      dueSoonMinor: 700_050,
      releasedMinor: 600_000,
      repaidMinor: 364_000,
    };
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/progress-reports': problem(403, 'Not yours.'),
      'GET /console/grant-overview': ok({ ...overview(), totals }),
    });
    openConsole('/northfield/');

    const figures = await screen.findByRole('group', { name: 'Grants at a glance' });
    expect(figures.textContent).toContain('Awarded£4,766,800.50Including £12,000 not yet released');
    expect(figures.textContent).toContain('Paid£4,563,450');
    expect(figures.textContent).toContain('£203,350.50');
    expect(figures.textContent).toContain('£7,000.50 due in the next 90 days');
    expect(figures.textContent).not.toContain('£4,766,801');
    // And says why they do not add up (#1077).
    expect(
      screen.getByText(
        '£6,000 of what was awarded is not to be paid: it was released when grants closed or an offer was withdrawn. Paid is before £3,640 that grantees paid back.',
      ),
    ).toBeTruthy();
  });

  it('says which form responses are the member’s to follow up, and which nobody has', async () => {
    const formId = '8c1f3a52-6f0e-4d2b-9a77-2f6f0c9d1e01';
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession({ modules: ['forms'] })),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/form-follow-ups': ok({
        mine: { count: 1, formId, mostFormId: formId },
        nobodys: { count: 4, formId: null, mostFormId: formId },
        places: { count: 2, formId, mostFormId: formId },
      }),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(waiting.getByText('1 form response for you to follow up')).toBeTruthy();
    expect(waiting.getByText('2 places free for people on a waiting list')).toBeTruthy();
    expect(waiting.getByRole('link', { name: /^Follow them up: / }).getAttribute('href')).toBe(
      `/northfield/forms/${formId}/responses`,
    );
    expect(waiting.getByText('4 form responses nobody has picked up')).toBeTruthy();
    expect(waiting.getByRole('link', { name: /^Hand them out: / }).getAttribute('href')).toBe(
      '/northfield/forms',
    );
  });

  it('sends somebody who can’t open the list of forms to the one with the most to follow up (#1193)', async () => {
    const formId = '8c1f3a52-6f0e-4d2b-9a77-2f6f0c9d1e01';
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession({ modules: ['forms'], roles: ['volunteer_coordinator'] })),
      'GET /console/form-follow-ups': ok({
        mine: { count: 5, formId: null, mostFormId: formId },
        nobodys: { count: 0, formId: null, mostFormId: null },
        places: { count: 0, formId: null, mostFormId: null },
      }),
    });
    openConsole('/northfield/');
    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(waiting.getByRole('link', { name: /^Follow them up: / }).getAttribute('href')).toBe(
      `/northfield/forms/${formId}/responses`,
    );
  });

  it('says how many conversations have messages waiting, and how many are the member’s', async () => {
    let mine = 2;
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/progress-reports': problem(403, 'Not yours.'),
      'GET /console/grant-overview': () => ok(overview()),
      'GET /console/waiting-conversations': () => messages(3, mine),
    });
    const first = openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(waiting.getByText('3 conversations with new messages or emails to check')).toBeTruthy();
    expect(waiting.getByText(/2 of them are on what you look after\./)).toBeTruthy();
    expect(waiting.getByRole('link', { name: /^Open them: / }).getAttribute('href')).toBe(
      '/northfield/messages-waiting',
    );
    first.unmount();

    mine = 0;
    openConsole('/northfield/');
    expect(await screen.findByText(/waiting for somebody on your team\./)).toBeTruthy();
  });

  it('names what it could not check rather than saying nothing is waiting, and tries again', async () => {
    let down = true;
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      'GET /console/progress-reports': () => (down ? problem(429, 'Too many.') : ok(ladder)),
      'GET /console/grant-overview': () => (down ? problem(500, 'Down.') : ok(overview())),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(
      waiting.getByText('We could not check everything that may be waiting for you'),
    ).toBeTruthy();
    expect(waiting.getByText('We could not load progress reports and your grants.')).toBeTruthy();
    expect(screen.queryByText('Nothing is waiting for you')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Grants at a glance' })).toBeNull();

    down = false;
    await userEvent.click(waiting.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('2 progress reports are late')).toBeTruthy();
    expect(screen.queryByText(/^We could not/)).toBeNull();
  });

  it('still lists what is waiting beside what it could not check', async () => {
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession()),
      'GET /console/approvals?view=to_decide': problem(500, 'Down.'),
      'GET /console/progress-reports': ok(ladder),
      'GET /console/grant-overview': ok(overview()),
    });
    openConsole('/northfield/');

    expect(await screen.findByText('2 progress reports are late')).toBeTruthy();
    expect(screen.getByText('We could not load approvals.')).toBeTruthy();
  });

  it('gives examples when most of the page could not be loaded', async () => {
    stubApi({
      [SESSION]: ok(
        consoleSession({ roles: ['tenant_admin'], modules: ['privacy', 'governance', 'passport'] }),
      ),
    });
    openConsole('/northfield/');

    expect(
      await screen.findByText(
        /^We could not load \d+ parts of this page, such as your tasks, approvals and rights requests\.$/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Nothing is waiting for you')).toBeNull();
  });

  it('says nothing is waiting when only figures are missing, and that they are', async () => {
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession({ roles: ['analyst'], modules: ['insight'] })),
      'GET /console/dashboards': problem(500, 'Down.'),
      'GET /console/reports': ok({ reports: [] }),
    });
    openConsole('/northfield/');

    expect(await screen.findByText('Some of this page did not load')).toBeTruthy();
    expect(screen.getByText('We could not load dashboards.')).toBeTruthy();
    expect(screen.getByText('Nothing is waiting for you')).toBeTruthy();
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
    expect(waiting.getByRole('link', { name: /^Check again: / }).getAttribute('href')).toBe(
      '/northfield/assure/checks?status=expired',
    );
  });

  it('tells whoever looks after funds which are over budget and which awards need one', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['funds_manager'], modules: ['funds'] })),
      'GET /console/funds-overview': ok({
        period: null,
        totals: [],
        openFunds: 6,
        todo: {
          awardsUnfunded: 3,
          awardsUneven: 1,
          fundsOver: 1,
          fundsShort: 2,
          fundsEnding: 1,
          fundsUnbudgeted: 0,
          movesWaiting: 0,
          chargesDue: 2,
        },
        strayIncome: [],
        warnDays: 90,
      }),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('1 fund is over its budget');
    expect(titles[1]).toContain('2 funds have promised more than is left in them');
    expect(titles[2]).toContain('4 awards or projects need their funds put right');
    expect(titles[3]).toContain('2 charges on funds are due');
    expect(titles).toHaveLength(4);
    expect(waiting.getByRole('link', { name: /^Choose funds: / }).getAttribute('href')).toBe(
      '/northfield/funds/awards',
    );
    expect(waiting.getByRole('link', { name: /^Check them: / }).getAttribute('href')).toBe(
      '/northfield/funds/charges',
    );
  });

  it('says of the payments waiting what Payments says: whose bank details are missing, and which came back', async () => {
    const waiting = (n: number, overrides: Record<string, unknown> = {}) => ({
      id: `8a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8${String(n)}`,
      payeePartyId: ids.programme,
      payeeName: 'Riverside Trust',
      amountMinor: 250_000,
      currency: 'GBP',
      base: { amountMinor: 250_000, currency: 'GBP', rate: null },
      dueOn: '2027-02-26',
      source: { module: 'grants', kind: 'award_payment', id: ids.round },
      status: 'waiting',
      runId: null,
      paidOn: null,
      payable: true,
      requestedAt: '2026-12-01T10:00:00.000Z',
      ...overrides,
    });
    const cameBack = {
      requestId: ids.review,
      cameBackOn: '2026-12-15',
      reason: 'account_closed',
      sameDetails: true,
    };
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession({ roles: ['payments_preparer'], modules: ['finance'] })),
      'GET /console/payments/requests?status=waiting': ok({
        currency: 'GBP',
        requests: [
          waiting(1),
          waiting(2, { paysAgain: cameBack }),
          // Two payments to one payee wait for the same bank details.
          waiting(3, { payeePartyId: ids.intake, payable: false }),
          waiting(4, { payeePartyId: ids.intake, payable: false }),
        ],
      }),
    });
    openConsole('/northfield/');

    const region = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const [line] = region.getAllByRole('listitem').map((item) => item.textContent);
    expect(line).toContain('4 payments waiting to be paid');
    expect(line).toContain('1 payee has no bank details in use yet.');
    expect(line).toContain('1 would go to the same bank details it came back from.');
  });

  it('says every payee has bank details in use only when a run could take every payment', async () => {
    stubApi({
      ...noTasks,
      [SESSION]: ok(consoleSession({ roles: ['payments_preparer'], modules: ['finance'] })),
      'GET /console/payments/requests?status=waiting': ok({
        currency: 'GBP',
        requests: [
          {
            id: '8a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c81',
            payeePartyId: ids.programme,
            payeeName: 'Riverside Trust',
            amountMinor: 250_000,
            currency: 'GBP',
            base: { amountMinor: 250_000, currency: 'GBP', rate: null },
            dueOn: '2027-02-26',
            source: { module: 'grants', kind: 'award_payment', id: ids.round },
            status: 'waiting',
            runId: null,
            paidOn: null,
            payable: true,
            requestedAt: '2026-12-01T10:00:00.000Z',
          },
        ],
      }),
    });
    openConsole('/northfield/');

    const region = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const [line] = region.getAllByRole('listitem').map((item) => item.textContent);
    expect(line).toContain('1 payment waiting to be paid');
    expect(line).toContain('Every payee has bank details in use.');
    expect(line).not.toContain('came back');
  });

  it('offers a payment run only to somebody who may make one (#1193)', async () => {
    for (const role of ['payments_approver', 'payments_releaser'] as const) {
      cleanup();
      const sent = stubApi({
        ...noTasks,
        [SESSION]: ok(consoleSession({ roles: [role], modules: ['finance'] })),
        'GET /console/approvals?view=to_decide': ok({ requests: [], nextCursor: null }),
      });
      openConsole('/northfield/');
      expect(await screen.findByText('Nothing is waiting for you')).toBeTruthy();
      expect(sent.map(({ key }) => key)).not.toContain(
        'GET /console/payments/requests?status=waiting',
      );
    }
  });

  it('tells whoever runs projects what is over budget, late or waiting for a contract', async () => {
    const coming = (n: number, kind: string, title: string, on: string, late = false) => ({
      kind,
      id: `7b6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8${String(n)}`,
      recordId: ids.programme,
      title,
      about: 'Lunch club',
      on,
      late,
      amountMinor: null,
      currency: null,
    });
    const overview = {
      openProjects: 4,
      totals: [
        {
          currency: 'EUR',
          projects: 1,
          budgetMinor: 500_000,
          spentMinor: 1_000,
          promisedMinor: 0,
          leftMinor: 499_000,
        },
        {
          currency: 'GBP',
          projects: 3,
          budgetMinor: 6_000_000,
          spentMinor: 2_345_600,
          promisedMinor: 100_000,
          leftMinor: 3_554_400,
        },
      ],
      currency: 'GBP',
      months: [],
      todo: {
        projectsLate: 2,
        projectsOver: 1,
        projectsUnbudgeted: 3,
        projectsUnreported: 1,
        purchasesQuoting: 5,
        purchasesWaiting: 0,
        purchasesApproved: 0,
        contractsEnding: 0,
        contractsOver: 1,
        contractsLate: 0,
        contractsUnapproved: 0,
      },
      coming: [
        coming(1, 'payment', 'Hall hire', '2026-12-01', true),
        coming(2, 'milestone', 'First workshop', '2027-01-08'),
      ],
      warnDays: 30,
    };
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['activities_manager'], modules: ['dca'] })),
      'GET /console/activities-overview': ok(overview),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('1 project is over its budget');
    expect(titles[1]).toContain('1 contract is past its last day');
    expect(titles[2]).toContain('2 projects have a late milestone');
    expect(titles).toHaveLength(3);
    expect(waiting.getByRole('link', { name: /^Open them: / }).getAttribute('href')).toBe(
      '/northfield/activities/contracts?show=over',
    );

    const { section, tiles } = await figuresOf('Activities');
    expect(tiles).toEqual([
      'Projects under way4',
      'Spent on them£23,456' + 'Of £60,000 budgeted',
      'Next date8 January 2027' + 'Milestone: First workshop',
    ]);
    expect(section.getByRole('link', { name: 'Open activities' }).getAttribute('href')).toBe(
      '/northfield/activities',
    );
  });

  it('tells whoever looks after supporters who is waiting to hear from them', async () => {
    const overview = {
      currency: 'GBP',
      today: '2026-12-22',
      year: { startsOn: '2026-04-01', endsOn: '2027-03-31' },
      raisedMinor: 4_812_000,
      lastYearToDateMinor: 3_950_000,
      gifts: 310,
      donors: 142,
      newDonors: 37,
      months: [],
      methods: [],
      regular: { givers: 0, yearlyMinor: 0 },
      pipeline: { asks: 0, amountMinor: 0, likelyMinor: 0 },
      legacies: { open: 0, toComeMinor: 0 },
      giftAid: { readyGifts: 0, readyTaxMinor: 0 },
      campaigns: [],
      todo: {
        toThank: 5,
        thanksLate: 2,
        unnamed: 9,
        missed: 1,
        asksLate: 0,
        legaciesLate: 0,
        campaignsOver: 0,
        unconfirmed: 0,
        undeclared: 40,
        lettersFailed: 0,
        paymentsToCheck: 0,
        sourcesStopped: 0,
      },
      coming: [
        {
          kind: 'pledge',
          recordId: ids.programme,
          title: 'Spring pledge',
          about: 'Rowan Ellery',
          on: '2027-01-08',
          late: false,
          amountMinor: 50_000,
          currency: 'GBP',
        },
      ],
      warnDays: 30,
    };
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['fundraiser'], modules: ['fundraising'] })),
      'GET /console/fundraising-overview': ok(overview),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('2 supporters have waited too long for a thank-you');
    expect(titles[1]).toContain('1 regular gift or pledge has a payment missing');
    expect(titles[2]).toContain('3 supporters to thank');
    expect(titles).toHaveLength(3);

    const { section, tiles } = await figuresOf('Fundraising');
    expect(tiles).toEqual([
      'Raised this year£48,120' + '£39,500 by this day last year',
      'Donors this year142' + '37 for the first time',
      'Next date8 January 2027' + 'Pledge due: Spring pledge',
    ]);
    expect(section.getByRole('link', { name: 'Open fundraising' }).getAttribute('href')).toBe(
      '/northfield/fundraising',
    );
  });

  it('shows a membership manager who is waiting, and how membership stands', async () => {
    const overview = {
      setUp: true,
      currency: 'GBP',
      now: {
        members: 183,
        organisations: 42,
        owedMinor: 96_000,
        paidMinor: 41_250,
        comingEvents: 3,
      },
      waiting: {
        applications: 4,
        toApprove: 2,
        unpaid: 6,
        renewals: 11,
        late: 5,
        over: 1,
        overdue: 7,
        attendance: 1,
        reviews: 0,
        paidAhead: 0,
        noContact: 0,
      },
      applications: [],
      over: [],
      events: [],
    };
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['membership_manager'], modules: ['membership'] })),
      'GET /console/membership/overview': ok(overview),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('4 membership applications to answer');
    expect(titles[1]).toContain('1 member has run out of time to renew');
    expect(titles[2]).toContain('7 membership payments are late');
    expect(titles[3]).toContain('1 members’ event has no attendance recorded');
    expect(titles).toHaveLength(4);

    const { section, tiles } = await figuresOf('Membership');
    expect(tiles).toEqual([
      'Members183' + '42 of them organisations',
      'Paid this month£412.50' + '£960 still owed',
      'Due to renew soon11',
    ]);
    expect(section.getByRole('link', { name: 'Open membership' }).getAttribute('href')).toBe(
      '/northfield/membership',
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

  /** The figures of a section of the home: each tile's label, value and detail run together. */
  const figuresOf = async (name: string) => {
    const section = within(await screen.findByRole('region', { name }));
    const tiles = section.getByRole('group', { name: `${name} at a glance` });
    return {
      section,
      tiles: within(tiles)
        .getAllByRole('term')
        .map((term) => term.parentElement?.textContent),
    };
  };

  it('shows a reviewer how their reviews stand, with the next date', async () => {
    const due = (reviewsDueOn: string | null) => ({ ...review(1).stage, reviewsDueOn });
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['reviewer'] })),
      'GET /console/reviews': ok({
        reviews: [
          review(1, { stage: due('2027-01-15') }),
          review(2, { stage: due('2027-01-08') }),
          review(3, { status: 'submitted', submittedAt: '2026-12-01T10:00:00.000Z' }),
          review(4, { status: 'submitted', submittedAt: '2026-12-02T10:00:00.000Z' }),
          review(5, { status: 'submitted', submittedAt: '2026-12-03T10:00:00.000Z' }),
        ],
      }),
    });
    openConsole('/northfield/');

    const { section, tiles } = await figuresOf('Your reviews');
    expect(tiles).toEqual([
      'Given to you5',
      'Submitted3' + '2 still to score',
      'Next due8 January 2027' + 'Community Spaces Fund, Autumn 2026',
    ]);
    expect(section.getByRole('link', { name: 'See your reviews' }).getAttribute('href')).toBe(
      '/northfield/reviews',
    );
  });

  it('shows someone who does due diligence the checks, the matches and the next visit', async () => {
    const { from, to } = visitWindow(todayIn('Europe/London'));
    const visit = (n: number, visitedOn: string, planned = true) => ({
      id: `7a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8${String(n)}`,
      organisationId: ids.programme,
      organisationName: `Organisation ${String(n)}`,
      applicationId: null,
      visitedOn,
      planned,
      type: 'in_person',
      openFollowUps: 0,
    });
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['due_diligence_officer'], modules: ['assure'] })),
      'GET /console/tasks/mine': problem(503, 'The service is busy.'),
      'GET /console/checks': ok({
        checks: [],
        counts: { in_progress: 2, complete: 7, expiring: 1, expired: 0 },
        truncated: false,
      }),
      'GET /console/screening-matches?status=open': ok({ matches: [], nextCursor: null }),
      [`GET /console/visits?from=${from}&to=${to}`]: ok({
        visits: [visit(1, to), visit(2, from), visit(3, from, false)],
        nextCursor: null,
      }),
    });
    openConsole('/northfield/');

    const { section, tiles } = await figuresOf('Due diligence');
    expect(tiles.slice(0, 3)).toEqual([
      'Checks under way2',
      'Checks complete7' + '1 runs out soon',
      'Possible matches to review0',
    ]);
    expect(tiles[3]).toMatch(/^Visits planned2The next is on \d+ \w+ \d{4}, to Organisation 2$/);
    expect(section.getByRole('link', { name: 'Open due diligence' }).getAttribute('href')).toBe(
      '/northfield/assure',
    );
  });

  it('shows a caseworker how their cases stand', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['case_worker'], modules: ['cases'] })),
      'GET /console/tasks/mine': problem(503, 'The service is busy.'),
      'GET /console/case-overview': ok({
        toDecide: [],
        toDecideCount: 0,
        waitingCount: 3,
        openCount: 12,
        mineCount: 5,
        lateCount: 2,
        seriousCount: 0,
        formCount: 0,
        copiesWaiting: [],
        actions: [],
        actionCount: 4,
        appointments: [],
        late: [],
      }),
    });
    openConsole('/northfield/');

    const { section, tiles } = await figuresOf('Your cases');
    expect(tiles).toEqual([
      'Your open work5' + '2 late for contact, a review or a start',
      'Your actions to do4',
      'Waiting to start3' + 'Accepted, not started yet',
    ]);
    expect(section.getByRole('link', { name: 'Open Case Management' }).getAttribute('href')).toBe(
      '/northfield/cases',
    );
  });

  it('shows whoever manages the team its members, invitations and tools', async () => {
    const member = (n: number, status = 'active') => ({
      id: `8a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8${String(n)}`,
      userId: `9a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8${String(n)}`,
      name: `Member ${String(n)}`,
      email: `member${String(n)}@example.org`,
      roles: ['reviewer'],
      status,
    });
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['tenant_admin'], modules: ['grants', 'crm'] })),
      'GET /console/team': ok({
        members: [member(1), member(2), member(3, 'suspended')],
        invitations: [
          {
            id: ids.round,
            email: 'new@example.org',
            roles: ['reviewer'],
            expiresAt: '2027-01-09T12:00:00.000Z',
          },
        ],
        ownRoles: [],
      }),
    });
    openConsole('/northfield/');

    const { section, tiles } = await figuresOf('Your team');
    expect(tiles.slice(0, 2)).toEqual([
      'Team members2' + '1 suspended',
      'Invitations waiting1' + 'The first runs out on 9 January 2027',
    ]);
    expect(tiles[2]).toMatch(/^Tools switched on2Of the \d+ in Fairfold$/);
    expect(section.getByRole('link', { name: 'Manage the team' }).getAttribute('href')).toBe(
      '/northfield/team',
    );
  });

  it('gives someone who reads reports the ones that changed lately, archived ones left out', async () => {
    const report = (n: number, updatedAt: string, archivedAt: string | null = null) => ({
      id: `6a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8${String(n)}`,
      kind: 'warehouse',
      name: `Report ${String(n)}`,
      description: n === 2 ? 'Awards by programme.' : null,
      version: 1,
      charts: ['bar', 'table'],
      archivedAt,
      updatedAt,
    });
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['analyst'], modules: ['insight'] })),
      'GET /console/dashboards': ok({ dashboards: [] }),
      'GET /console/reports': ok({
        reports: [
          report(1, '2026-10-01T12:00:00.000Z'),
          report(2, '2026-12-01T12:00:00.000Z'),
          report(3, '2026-12-15T12:00:00.000Z', '2026-12-16T12:00:00.000Z'),
        ],
      }),
    });
    openConsole('/northfield/');

    const section = within(await screen.findByRole('region', { name: 'Reports changed lately' }));
    expect(section.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Report 2Awards by programme.Changed on 1 December 2026',
      'Report 1' + 'Changed on 1 October 2026',
    ]);
    expect(section.getByRole('link', { name: 'Report 2' }).getAttribute('href')).toBe(
      '/northfield/insight?view=report&id=6a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c82',
    );
    expect(section.getByRole('link', { name: 'See the reports' }).getAttribute('href')).toBe(
      '/northfield/insight?view=reports',
    );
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
        awaitingReply: 1,
        awaitingFirst: ids.programme,
        holdsOpen: 3,
        holdsToReview: 2,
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
        proposals: [],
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
    expect(titles[3]).toContain('1 person is waiting for your reply about their data');
    expect(waiting.getByRole('link', { name: /^Reply to them: / }).getAttribute('href')).toBe(
      `/northfield/privacy?view=request&id=${ids.programme}`,
    );
    expect(titles[4]).toContain('2 legal holds are due to be looked at again');
    expect(titles[5]).toContain('1 impact assessment is due for review');
    expect(titles[6]).toContain('2 meetings to finish');
    expect(titles[6]).toContain('The oldest was on 4 November 2026.');
    // One breach opens on itself.
    expect(waiting.getByRole('link', { name: /^Act on them: / }).getAttribute('href')).toBe(
      `/northfield/privacy?view=breach&id=${ids.round}`,
    );
    expect(waiting.getByRole('link', { name: /^Finish them: / }).getAttribute('href')).toBe(
      '/northfield/governance',
    );
    // The administrator may not read applications, so the page does not promise grants.
    expect(screen.getByText('What is waiting for you at Northfield Foundation.')).toBeTruthy();
  });

  it('tells the keeper of a profile what funders and documents are waiting for', async () => {
    const todo = (kind: string, id: string, on: string) => ({ kind, id, name: 'Eastmere', on });
    stubApi({
      [SESSION]: ok(consoleSession({ roles: ['tenant_admin'], modules: ['passport'] })),
      'GET /console/organisation-profile': ok({
        details: null,
        extraDetails: [],
        people: [],
        documents: [],
        years: [],
        bankAccounts: [],
        todo: [
          todo('share_waiting', ids.round, '2027-01-06'),
          todo('document_run_out', ids.programme, '2026-12-10'),
        ],
        currency: 'GBP',
        ready: { done: 1, of: 9 },
      }),
    });
    openConsole('/northfield/');

    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles[0]).toContain('1 document in your profile has run out');
    expect(titles[1]).toContain('1 request for your profile is waiting');
    expect(waiting.getByRole('link', { name: /^Answer them: / }).getAttribute('href')).toBe(
      `/northfield/organisation-profile/shares/${ids.round}`,
    );
    // No grants and no forms, so nothing to keep a question bank for.
    expect(screen.queryByRole('link', { name: 'Question bank' })).toBeNull();
  });

  it('sends a member back to their own funding gaps, and an administrator to data that failed', async () => {
    const todo = {
      failing: [{ id: ids.round, title: 'Made-up grants', reason: 'refused' }],
      stale: 1,
      unplaced: 3,
      unplacedGrants: 9,
      gapsDue: 4,
      myGapsDue: 2,
      openGaps: 6,
    };
    const answers = (role: 'tenant_admin' | 'programme_manager') => ({
      [SESSION]: ok(consoleSession({ roles: [role], modules: ['atlas'] })),
      'GET /console/funding-map/todo': ok(todo),
    });
    stubApi(answers('programme_manager'));
    const { unmount } = openConsole('/northfield/');
    const mine = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    expect(mine.getByText('2 funding gaps of yours are due another look')).toBeTruthy();
    expect(
      mine.getByRole('link', { name: /^Look again: 2 funding gaps of yours/ }).getAttribute('href'),
    ).toBe('/northfield/funding-map/gaps?show=due');
    expect(mine.queryByText(/did not load$/)).toBeNull();
    unmount();

    stubApi(answers('tenant_admin'));
    openConsole('/northfield/');
    expect(await screen.findByText('1 source of open grants data did not load')).toBeTruthy();
  });

  it('tells whoever writes bids what is late, due and about to close', async () => {
    const counts = {
      sign_off: 1,
      bid_late: 1,
      report_late: 1,
      bid_due: 0,
      report_due: 1,
      answer_overdue: 0,
      fund_closing: 2,
      answer_review: 3,
    };
    const answers = (role: 'bid_manager' | 'bid_signatory') => ({
      [SESSION]: ok(consoleSession({ roles: [role], modules: ['finder'] })),
      'GET /console/bid-manager/todo': ok({ items: [], counts }),
    });
    stubApi(answers('bid_manager'));
    const { unmount } = openConsole('/northfield/');
    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles).toHaveLength(3);
    expect(titles[0]).toContain('2 bids or reports to funders are late');
    expect(titles[1]).toContain('1 bid or report to a funder is due soon');
    expect(titles[2]).toContain('2 funds you meant to bid for close soon');
    unmount();

    // Somebody who only signs bids off is told by their approvals, and not twice.
    const sent = stubApi(answers('bid_signatory'));
    openConsole('/northfield/');
    await screen.findByRole('heading', { name: 'Home' });
    expect(sent.some(({ key }) => key.includes('bid-manager'))).toBe(false);
  });

  it('tells whoever looks after volunteers and vacancies what is waiting', async () => {
    const answers = (roles: ('volunteer_coordinator' | 'recruiter' | 'reviewer')[]) => ({
      [SESSION]: ok(consoleSession({ roles, modules: ['volunteers', 'people'] })),
      'GET /console/volunteering/overview': ok({
        setUp: true,
        now: { active: 9, applying: 3, openRoles: 2, minutesLastYear: 0 },
        waiting: {
          applications: 3,
          hours: 2,
          claimsToCheck: 0,
          claimsToApprove: 0,
          claimsToPay: 0,
          lapsingSoon: 1,
          lapsed: 1,
          missing: 0,
          attendance: 2,
          placesToFill: 5,
        },
        applications: [],
        shifts: [],
        evidence: [],
      }),
      'GET /console/recruitment/overview': ok({
        setUp: true,
        timeZone: 'Europe/London',
        now: { openVacancies: 1, candidates: 4, interviewsThisWeek: 0, offersOut: 1 },
        waiting: {
          toApprove: 0,
          toAdvertise: 0,
          toSift: 2,
          mine: 1,
          siftToFinish: 0,
          noSlot: 1,
          attendance: 0,
          offersToAnswer: 1,
          checksToSee: 1,
          referencesToRead: 1,
          noOutcome: 0,
          clearing: 0,
        },
        vacancies: [],
        candidates: [],
        interviews: [],
      }),
    });
    stubApi(answers(['volunteer_coordinator', 'recruiter']));
    const { unmount } = openConsole('/northfield/');
    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }));
    const titles = waiting.getAllByRole('listitem').map((item) => item.textContent);
    expect(titles).toHaveLength(5);
    expect(titles[0]).toContain('3 people have applied to volunteer');
    expect(titles[1]).toContain('1 volunteer check has lapsed');
    expect(titles[2]).toContain('1 candidate for you to score');
    expect(titles[3]).toContain('4 records of volunteers’ time to finish');
    expect(titles[4]).toContain('3 recruitment steps to finish');
    unmount();

    const sent = stubApi(answers(['reviewer']));
    openConsole('/northfield/');
    await screen.findByRole('heading', { name: 'Home' });
    expect(sent.some(({ key }) => /volunteering|recruitment/.test(key))).toBe(false);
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
      ...noTasks,
      [SESSION]: ok(consoleSession({ roles: ['analyst'], modules: ['insight'] })),
      'GET /console/reports': ok({ reports: [] }),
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
