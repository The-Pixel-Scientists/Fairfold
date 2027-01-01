// SPDX-License-Identifier: AGPL-3.0-or-later

import { shippedRules } from '@pixel-scientists/grants/contracts';
import type { SubmissionRating, Terms } from '@pixel-scientists/grants/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { SESSION } from '../programme/fixtures.ts';
import { detail, ids, manager, ok, uuid } from './fixtures.ts';

setUpConsoleTests();

const one = detail({ decision: { outcome: 'accepted', released: true } });

const row = (n: number, change: Record<string, unknown> = {}) => ({
  id: uuid(500 + n),
  organisation: { id: uuid(600 + n), name: `Grantee ${String(n)}` },
  programme: { id: ids.programme, title: 'Community Fund' },
  round: { id: ids.round, title: 'Autumn 2026' },
  status: 'live',
  currency: 'GBP',
  awardMinor: 1_000_000,
  paidMinor: 400_000,
  remainingMinor: 600_000,
  nextPayment: { dueOn: '2027-10-01', amountMinor: 600_000 },
  nextReport: { dueOn: '2027-03-31', title: 'Half-year report', late: true },
  reportsLate: 1,
  officer: { membershipId: uuid(700), name: 'Ada Reed' },
  decidedAt: '2026-11-20T10:00:00.000Z',
  custom: {},
  ...change,
});

const register = (grants: ReturnType<typeof row>[]) => ({
  currency: 'GBP',
  missingRates: [],
  totals: {
    grants: grants.length,
    live: grants.length,
    awardedMinor: 2_000_000,
    paidMinor: 800_000,
    remainingMinor: 1_200_000,
    dueSoonMinor: 600_000,
    reportsLate: 1,
  },
  grants,
  page: 1,
  pages: 1,
  programmes: [{ id: ids.programme, title: 'Community Fund' }],
  fields: [],
});

describe('the grants register', () => {
  it('lists every grant with its figures and what is due, and totals them', async () => {
    stubApi({
      ...manager(),
      'GET /console/grants': ok(register([row(1), row(2, { nextReport: null, reportsLate: 0 })])),
      'GET /console/grant-years': ok({
        currency: 'GBP',
        missingRates: [],
        years: [
          {
            year: 2025,
            name: '2025/26',
            awarded: 3,
            awardedMinor: 3_000_000,
            paidMinor: 1_000_000,
          },
          {
            year: 2026,
            name: '2026/27',
            awarded: 2,
            awardedMinor: 2_000_000,
            paidMinor: 2_500_000,
          },
        ],
      }),
    });
    openConsole('/northfield/grants');

    const table = await screen.findByRole('table', { name: 'Grants' });
    const [first] = within(table).getAllByRole('row').slice(1);
    expect(first?.textContent).toContain('Grantee 1Community Fund, Autumn 2026');
    expect(first?.textContent).toContain('£10,000£4,000£6,000');
    expect(within(first as HTMLElement).getByText('1 late')).toBeTruthy();
    expect(within(table).getByText('None open')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Grant totals' }).textContent).toContain(
      'Still to pay£12,000£6,000 due in the next 90 days',
    );
    expect(within(table).getByRole('link', { name: 'Grantee 1' }).getAttribute('href')).toBe(
      `/northfield/grants/${uuid(501)}`,
    );

    // Under the whole register, every grant's money by year (#281).
    const years = within(await screen.findByRole('region', { name: 'Awarded and paid each year' }));
    expect(years.getByText('In 2026/27 you awarded £20,000 and paid £25,000.')).toBeTruthy();
    expect(years.getByRole('img').getAttribute('aria-label')).toBe(
      'Paired bars for 2 years. 2025/26: £30,000 awarded, £10,000 paid. 2026/27: £20,000 awarded, £25,000 paid.',
    );
  });

  it('leads to how grants are doing only for somebody who may see it (#1193)', async () => {
    for (const permissions of [
      ['grants.applications.read'],
      ['grants.applications.read', 'grants.progress.read'],
    ]) {
      cleanup();
      stubApi({
        ...manager(),
        [SESSION]: ok({ ...consoleSession(), permissions }),
        'GET /console/grants': ok(register([row(1)])),
      });
      openConsole('/northfield/grants');
      await screen.findByRole('link', { name: /Grantee 1/ });
      const page = within(screen.getByRole('main'));
      expect(page.queryAllByRole('link', { name: 'How grants are doing' })).toHaveLength(
        permissions.length - 1,
      );
    }
  });

  it('filters by status in the address, and says when nothing matches', async () => {
    const user = userEvent.setup();
    stubApi({
      ...manager(),
      'GET /console/grants': ok(register([row(1)])),
      'GET /console/grants?status=closed': ok(register([])),
    });
    openConsole('/northfield/grants');

    await screen.findByRole('table', { name: 'Grants' });
    await user.selectOptions(screen.getByLabelText('Status'), 'closed');
    expect(await screen.findByRole('heading', { name: 'No grants match' })).toBeTruthy();
    expect(window.location.search).toBe('?status=closed');
    // One button takes every filter off, in the same words as on the other lists.
    expect(screen.getByRole('button', { name: 'Clear the search and filters' })).toBeTruthy();
    // The years are every grant's, so a filtered list does not show them.
    expect(screen.queryByRole('region', { name: 'Awarded and paid each year' })).toBeNull();
  });

  it("filters by the funder's own list fields", async () => {
    const user = userEvent.setup();
    const regionField = {
      key: 'region',
      label: 'Region',
      help: '',
      type: 'choice',
      records: ['grant'],
      classification: 'internal',
      options: [
        { key: 'north', label: 'North' },
        { key: 'south', label: 'South' },
      ],
    };
    const withField = (grants: ReturnType<typeof row>[]) => ({
      ...register(grants),
      fields: [regionField],
    });
    stubApi({
      ...manager(),
      'GET /console/grants': ok(withField([row(1, { custom: { region: 'north' } })])),
      'GET /console/grants?field=region&value=south': ok(withField([])),
    });
    openConsole('/northfield/grants');

    await screen.findByRole('table', { name: 'Grants' });
    await user.selectOptions(screen.getByLabelText('Your own fields'), 'region=south');
    expect(await screen.findByRole('heading', { name: 'No grants match' })).toBeTruthy();
    expect(window.location.search).toBe('?field=region&value=south');
  });
});

/** The grant on `one`: £2,000 more and its report three weeks later than first agreed. */
const terms: Terms = {
  currency: 'GBP',
  fixed: { at: '2026-12-03T10:00:00.000Z', because: 'agreement' },
  dates: {
    heldBy: 'grant',
    startsOn: { original: '2026-12-10', agreed: '2026-12-10', actual: '2026-12-14' },
    endsOn: { original: '2099-06-30', agreed: '2099-10-31', actual: null },
    change: 'by_variation',
    mayEnterOriginal: false,
  },
  award: { originalMinor: 1_000_000, agreedMinor: 1_200_000, actualMinor: 600_000 },
  payments: {
    originalKnown: true,
    rows: [
      {
        id: uuid(811),
        original: { dueOn: '2026-12-15', amountMinor: 400_000 },
        agreed: { dueOn: '2026-12-15', amountMinor: 600_000 },
        actual: { paidOn: '2026-12-14', amountMinor: 600_000 },
      },
      {
        id: uuid(812),
        original: null,
        agreed: { dueOn: '2099-06-15', amountMinor: 600_000 },
        actual: null,
      },
      {
        id: uuid(813),
        original: { dueOn: '2099-03-15', amountMinor: 600_000 },
        agreed: null,
        actual: null,
      },
    ],
  },
  reports: [
    {
      id: uuid(821),
      title: 'First year report',
      original: '2027-01-10',
      agreed: '2027-01-31',
      actual: '2027-01-30',
      moves: [
        {
          id: uuid(841),
          from: '2027-01-10',
          to: '2027-01-31',
          reason: 'The evaluation ran late.',
          by: 'Ada Reed',
          at: '2027-01-05T10:00:00.000Z',
          askedIn: { conversationId: uuid(861), messageId: uuid(862) },
        },
      ],
    },
  ],
  budget: { originalKnown: true, rows: [] },
  updatedAt: '2026-12-14T10:00:00.000Z',
};

/** What a grant's page reads, for the grant made on `one`. */
function grantStubs(change: Partial<Terms> = {}) {
  const base = `/console/submissions/${one.id}`;
  return {
    [`GET ${base}`]: ok(one),
    [`GET ${base}/terms`]: ok({ ...terms, ...change }),
    [`GET ${base}/award`]: ok({
      currency: 'GBP',
      awardMinor: 1_200_000,
      decidedMinor: 1_000_000,
      financeReference: null,
      repaidMinor: 0,
      writtenBackMinor: 0,
      stillToPayMinor: 0,
      repayments: [],
      released: true,
      paidMinor: 600_000,
      budgetUnderspendMinor: 0,
      agreement: {
        id: uuid(801),
        terms: 'Terms',
        state: 'accepted',
        offeredAt: '2026-12-01T10:00:00.000Z',
        acceptedAt: '2026-12-03T10:00:00.000Z',
      },
      conditions: [],
      reports: [
        { id: uuid(821), title: 'First year report', dueOn: '2027-01-31', state: 'submitted' },
      ],
      variations: [],
      closeout: null,
      closeBlockers: ['reports_open'],
    }),
    [`GET ${base}/payments`]: ok({
      currency: 'GBP',
      awardMinor: 1_200_000,
      paymentsOn: true,
      changes: 'by_variation',
      payments: [
        {
          id: uuid(811),
          dueOn: '2026-12-15',
          amountMinor: 600_000,
          basis: 'liability',
          condition: '',
          paidOn: '2026-12-14',
          sent: null,
          held: null,
        },
        {
          id: uuid(812),
          dueOn: '2099-06-15',
          amountMinor: 600_000,
          basis: 'liability',
          condition: '',
          paidOn: null,
          sent: null,
          held: null,
        },
      ],
      totals: { scheduledMinor: 1_200_000, paidMinor: 600_000, unscheduledMinor: 0 },
    }),
    [`GET ${base}/budget`]: ok({
      currency: 'GBP',
      lines: [],
      totals: { plannedMinor: 0, contractedMinor: 0, actualMinor: 0, underspendMinor: 0 },
    }),
    [`GET ${base}/progress-reports`]: ok({
      awarded: true,
      reports: [
        {
          id: uuid(821),
          title: 'First year report',
          dueOn: '2027-01-31',
          state: 'submitted',
          step: 'to_review',
          submittedAt: '2027-01-30T10:00:00.000Z',
          opensOn: '2027-01-17',
          writable: false,
          returnNotes: [],
          covers: null,
          daysLate: 0,
          reminders: 0,
          remindedAt: null,
          body: 'It went well.',
          definition: null,
          answers: {},
          reviewedAt: null,
        },
      ],
    }),
  };
}

/** The words in each cell of a table, row by row, without its headings. */
const cellsOf = (name: RegExp) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('row')
    .slice(1)
    .map((line) => [...line.children].map((cell) => cell.textContent));

const DATES_TABLE = /^The grant’s dates and award/;

const enterDate = (legend: string, date: string) => {
  fireEvent.change(screen.getByLabelText(legend), { target: { value: date } });
};

describe('a grant’s dates and award', () => {
  it('stand side by side as first agreed, as agreed now and as they happened', async () => {
    stubApi({ ...manager(), ...grantStubs() });
    openConsole(`/northfield/grants/${one.id}`);
    await screen.findByRole('table', { name: DATES_TABLE });
    expect(cellsOf(DATES_TABLE)).toEqual([
      ['Starts', '10 Dec 2026', '10 Dec 2026', '14 Dec 2026'],
      ['Ends', '30 Jun 2099', '31 Oct 2099', 'Not yet'],
      ['Award', '£10,000', '£12,000', '£6,000 paid'],
    ]);
    expect(
      screen.getByText(
        'The original was kept on 3 December 2026, when the grantee accepted the agreement.',
      ),
    ).toBeTruthy();
  });

  it('say what nobody recorded, and take the first dates by hand', async () => {
    const user = userEvent.setup();
    const none = { original: null, agreed: null, actual: null };
    const unknown = {
      fixed: { at: '2026-12-03T10:00:00.000Z', because: 'earlier' as const },
      dates: { ...terms.dates, startsOn: none, endsOn: none, mayEnterOriginal: true },
    };
    const saved = { ...terms, ...unknown, dates: terms.dates };
    const url = `PUT /console/submissions/${one.id}/dates`;
    const sent = stubApi({ ...manager(), ...grantStubs(unknown), [url]: ok(saved) });
    openConsole(`/northfield/grants/${one.id}`);
    await screen.findByRole('table', { name: DATES_TABLE });
    expect(cellsOf(DATES_TABLE).slice(0, 2)).toEqual([
      ['Starts', 'Not recorded', 'Not recorded', 'Not yet'],
      ['Ends', 'Not recorded', 'Not recorded', 'Not yet'],
    ]);

    await user.click(screen.getByRole('button', { name: 'Add the dates' }));
    enterDate('First agreed end', '2099-06-30');
    enterDate('Agreed start', '2026-12-10');
    enterDate('Agreed end', '2099-10-31');
    await user.click(screen.getByRole('button', { name: 'Save the dates' }));
    expect(await screen.findByText('Dates saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === url)?.body).toEqual({
      startsOn: '2026-12-10',
      endsOn: '2099-10-31',
      startedOn: null,
      endedOn: null,
      original: { startsOn: null, endsOn: '2099-06-30' },
    });
    expect(cellsOf(DATES_TABLE)[1]).toEqual(['Ends', '30 Jun 2099', '31 Oct 2099', 'Not yet']);
  });

  it('change by asking for new ones once the grantee has accepted', async () => {
    const user = userEvent.setup();
    const stubs = grantStubs();
    const base = `/console/submissions/${one.id}`;
    const award = stubs[`GET ${base}/award`]?.body as Record<string, unknown>;
    const asked = {
      id: uuid(851),
      kind: 'dates',
      reason: 'The hall opens late.',
      awardBeforeMinor: 1_200_000,
      awardAfterMinor: 1_200_000,
      dates: {
        startsBefore: '2026-12-10',
        startsAfter: '2026-12-10',
        endsBefore: '2099-10-31',
        endsAfter: '2099-12-31',
      },
      payments: [],
      status: 'waiting',
      createdAt: '2026-12-20T10:00:00.000Z',
      mine: true,
      approval: null,
    };
    const sent = stubApi({
      ...manager(),
      ...stubs,
      [`POST ${base}/new-dates`]: ok({ ...award, variations: [asked] }),
    });
    openConsole(`/northfield/grants/${one.id}`);
    await user.click(await screen.findByRole('button', { name: 'Ask for new dates' }));

    await user.click(screen.getByRole('button', { name: 'Ask for approval' }));
    expect(await screen.findAllByText('Say why the date needs to change.')).not.toHaveLength(0);

    enterDate('New end', '2099-12-31');
    await user.type(screen.getByLabelText('Why the dates are changing'), 'The hall opens late.');
    await user.click(screen.getByRole('button', { name: 'Ask for approval' }));
    // In what needs doing, in the panel at the top and among the variations.
    expect(await screen.findAllByText(/ends 31 Dec 2099, was 31 Oct 2099/)).toHaveLength(3);
    expect(sent.find(({ key }) => key === `POST ${base}/new-dates`)?.body).toEqual({
      startsOn: '2026-12-10',
      endsOn: '2099-12-31',
      reason: 'The hall opens late.',
    });
    // One change of dates waits at a time.
    expect(screen.queryByRole('button', { name: 'Ask for new dates' })).toBeNull();
  });
});

describe('a grant’s page', () => {
  it('leads with its figures and what needs doing, then its payments and reports', async () => {
    stubApi({ ...manager(), ...grantStubs() });
    openConsole(`/northfield/grants/${one.id}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: one.organisation.name }),
    ).toBeTruthy();
    const figures = screen.getByRole('group', { name: 'Grant figures' });
    expect(figures.textContent).toContain('Awarded£12,000Varied from £10,000');
    expect(figures.textContent).toContain('Paid£6,00050% of the award');
    const steps = screen.getByRole('region', { name: 'What needs doing' });
    expect(within(steps).getByText('Review the progress report “First year report”')).toBeTruthy();
    expect(
      within(steps).getByRole('link', { name: 'Review the report' }).getAttribute('href'),
    ).toBe(`/northfield/submissions/${one.id}#reports`);
    const payments = cellsOf(/^Payment schedule/);
    expect(payments).toEqual([
      ['15 Dec 2026£4,000', '15 Dec 2026£6,000Liability', '14 Dec 2026£6,000Paid'],
      ['Added later', '15 Jun 2099£6,000Liability', expect.stringContaining('Scheduled')],
      ['15 Mar 2099£6,000', expect.stringContaining('Taken out'), ''],
    ]);
    expect(cellsOf(/^Progress reports/)).toEqual([
      ['First year report', '10 Jan 2027', '31 Jan 2027', expect.stringContaining('30 Jan 2027')],
    ]);
    // One in the menu, one in the breadcrumbs.
    expect(screen.getAllByRole('link', { name: 'Grants' })).toHaveLength(2);
  });

  it('names what the button beside the status changes', async () => {
    stubApi({
      ...manager(),
      ...grantStubs(),
      [`GET /console/submissions/${one.id}/lifecycle`]: ok({
        status: { status: 'awarded', effectiveOn: '2026-05-22' },
        history: [],
        roles: [],
      }),
    });
    openConsole(`/northfield/grants/${one.id}`);

    const panel = within(await screen.findByRole('region', { name: 'Status and people' }));
    expect(await panel.findByText('In delivery')).toBeTruthy();
    // "Change" alone says nothing to someone who hears only the button.
    expect(panel.getByRole('button', { name: 'Change the status' })).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Change' })).toBeNull();
  });

  it('follows a change of status on the whole page (#1209)', async () => {
    const user = userEvent.setup();
    const at = `/console/submissions/${one.id}`;
    const stubs = grantStubs();
    const award = stubs[`GET ${at}/award`]?.body as Record<string, unknown>;
    let withdrawn = false;
    const given = (status: string) => ({
      status: { status, effectiveOn: '2026-05-22' },
      next: null,
      history: [],
      roles: [],
    });
    stubApi({
      ...manager(),
      ...stubs,
      [`GET ${at}/award`]: () =>
        ok({ ...award, offerWithdrawn: withdrawn, stillToPayMinor: withdrawn ? 0 : 600_000 }),
      [`GET ${at}/lifecycle`]: ok(given('awarded')),
      [`POST ${at}/lifecycle/status`]: () => {
        withdrawn = true;
        return ok(given('offer_withdrawn'));
      },
    });
    openConsole(`/northfield/grants/${one.id}`);

    const figures = await screen.findByRole('group', { name: 'Grant figures' });
    expect(figures.textContent).toContain('Still to pay£6,000');
    const panel = within(await screen.findByRole('region', { name: 'Status and people' }));
    await user.click(await panel.findByRole('button', { name: 'Change the status' }));
    await user.click(panel.getByRole('button', { name: 'Change the status' }));

    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Grant figures' }).textContent).toContain(
        'Still to pay£0',
      );
    });
    // The head of the page as well as the panel, which keeps what it said.
    expect(screen.getAllByText('Offer withdrawn').length).toBeGreaterThan(1);
    expect(screen.queryByText('Live')).toBeNull();
    expect(panel.getByText('The status has changed.')).toBeTruthy();
  });

  it('shows what the grantee reported to Impact, when Impact is on (#275)', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'impact'] })),
      ...grantStubs(),
      [`GET /console/grant-figures?applicationId=${one.id}`]: ok({
        figures: [
          {
            id: uuid(901),
            frameworkId: uuid(902),
            indicatorId: uuid(903),
            applicationId: one.id,
            programmeId: ids.programme,
            reportId: null,
            report: null,
            periodStart: '2026-07-01',
            periodEnd: '2026-09-30',
            value: 34,
            note: '',
            state: 'submitted',
            question: '',
            resultId: null,
            reportedAt: '2026-10-02T10:00:00.000Z',
            updatedAt: '2026-10-02T10:00:00.000Z',
            evidenceCount: 0,
            framework: { id: uuid(902), name: 'Connected communities' },
            indicator: {
              name: 'Devices lent or given',
              unit: 'count',
              unitLabel: 'devices',
              currency: null,
            },
          },
        ],
      }),
    });
    openConsole(`/northfield/grants/${one.id}`);

    const figures = await screen.findByRole('table', { name: 'Figures the grantee reported' });
    expect(within(figures).getByText('Devices lent or given')).toBeTruthy();
    expect(within(figures).getByText('34 devices')).toBeTruthy();
    expect(within(figures).getByText('Waiting for you')).toBeTruthy();
    expect(
      within(figures).getByRole('link', { name: 'Connected communities' }).getAttribute('href'),
    ).toBe(`/northfield/impact/${uuid(902)}`);
    expect(screen.getByText(/1 is waiting for you on the framework's page/)).toBeTruthy();
  });
});

describe('a grant’s visits', () => {
  it('are listed with what they left to do, when Due Diligence is on (#1167)', async () => {
    const visit = {
      id: uuid(951),
      organisationId: uuid(952),
      organisationName: one.organisation.name,
      applicationId: one.id,
      visitedOn: '2026-12-09',
      planned: false,
      type: 'in_person',
      openFollowUps: 1,
    };
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'assure'] })),
      ...grantStubs(),
      [`GET /console/visits?applicationId=${one.id}`]: ok({
        visits: [visit, { ...visit, id: uuid(953), visitedOn: '2026-10-01', openFollowUps: 0 }],
        nextCursor: null,
      }),
    });
    openConsole(`/northfield/grants/${one.id}`);

    const visits = within(await screen.findByRole('region', { name: 'Visits' }));
    expect(
      (await visits.findByRole('link', { name: '9 December 2026' })).getAttribute('href'),
    ).toBe(`/northfield/assure/visits/${uuid(951)}`);
    expect(visits.getByText('1 open follow-up')).toBeTruthy();
    expect(visits.getByText('No open follow-ups')).toBeTruthy();
  });
});

describe('a grant’s rating', () => {
  const url = `/console/submissions/${one.id}/rating`;
  const worked = {
    rating: 'amber' as const,
    workedOut: 'amber' as const,
    checks: [
      { check: 'reports' as const, rating: 'amber' as const, words: '1 report is 9 days late' },
      { check: 'conditions' as const, rating: null, words: 'It has no conditions' },
    ],
    byHand: null,
  };
  const byHand = {
    rating: 'red' as const,
    reason: 'The lead has left.',
    until: '2099-01-31',
    by: 'Ada Reed',
    at: '2026-12-29T10:00:00.000Z',
  };
  const setByHand: SubmissionRating = {
    current: { ...worked, rating: 'red', byHand },
    history: [{ ...byHand, endedAt: null }],
  };

  it('says why, is set by hand with a reason and a last day, and is given back', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...manager(),
      ...grantStubs(),
      'GET /console/rating-rules': ok({ ...shippedRules, updatedAt: null }),
      [`GET ${url}`]: ok({ current: worked, history: [] }),
      [`PUT ${url}`]: ok(setByHand),
      [`DELETE ${url}`]: ok({
        current: worked,
        history: [{ ...byHand, endedAt: '2026-12-29T11:00:00.000Z' }],
      }),
    });
    openConsole(`/northfield/grants/${one.id}`);
    const panel = within(await screen.findByRole('region', { name: 'Rating' }));
    expect(panel.getByText('Because 1 report is 9 days late.')).toBeTruthy();
    expect(panel.getByText('Amber from 1 day, red from 28 days')).toBeTruthy();

    await user.click(panel.getByRole('button', { name: 'Set by hand' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Set the rating by hand' }));
    await user.click(dialog.getByRole('button', { name: 'Set the rating' }));
    expect(dialog.getAllByText('Choose red, amber or green.').length).toBeGreaterThan(0);
    await user.click(dialog.getByRole('radio', { name: /^Red/ }));
    await user.type(dialog.getByLabelText('Why'), 'The lead has left.');
    fireEvent.change(dialog.getByLabelText('Until'), { target: { value: '2099-01-31' } });
    await user.click(dialog.getByRole('button', { name: 'Set the rating' }));

    expect(await panel.findByText('Set by hand until 31 January 2099')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${url}`)?.body).toEqual({
      rating: 'red',
      reason: 'The lead has left.',
      until: '2099-01-31',
    });
    await user.click(panel.getByRole('button', { name: 'Go back to the worked-out one' }));
    expect(await panel.findByText('Because 1 report is 9 days late.')).toBeTruthy();
    expect(panel.queryByText(/^Set by hand until/)).toBeNull();
  });
});
