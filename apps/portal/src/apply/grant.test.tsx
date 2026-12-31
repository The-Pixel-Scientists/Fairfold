// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An award's own page, for its grantee: the headline figures, what the
// funder is waiting for, the reports, payments, spending and figures sent
// so far with their dates, the parts a funder does not use left out, and
// the ways to it from the list of applications, the application and the
// outcome. "See your application" opens what was sent, not a status line.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import { APPLICATION_ID, application, applicationServer } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const base = `/portal/applications/${APPLICATION_ID}`;

const awarded = application({
  status: 'awarded',
  submittedAt: '2026-10-14T12:00:00.000Z',
  outcome: { result: 'accepted', amount: { amountMinor: 850_000, currency: 'GBP' } },
});

const report = (n: number, change: object = {}) => ({
  id: `00000000-0000-4000-8000-00000000080${String(n)}`,
  title: `Quarter ${String(n)} report`,
  dueOn: `2027-0${String(n * 3)}-28`,
  state: 'due',
  step: 'upcoming',
  submittedAt: null,
  opensOn: `2027-0${String(n * 3)}-14`,
  writable: false,
  returnNotes: [],
  covers: null,
  ...change,
});

const agreement = (change: object = {}) => ({
  currency: 'GBP',
  awardMinor: 850_000,
  agreement: {
    terms: 'Spend it on the project.',
    state: 'accepted',
    offeredAt: '2026-10-20T09:00:00.000Z',
    acceptedAt: '2026-10-22T09:00:00.000Z',
  },
  conditions: [
    {
      id: '00000000-0000-4000-8000-000000000e01',
      title: 'Bank details',
      reportId: null,
      state: 'met',
    },
  ],
  payments: [
    { dueOn: '2026-11-01', amountMinor: 425_000, paid: true, paidOn: '2026-11-03' },
    { dueOn: '2027-05-01', amountMinor: 425_000, paid: false },
  ],
  closed: false,
  ...change,
});

const spend = {
  currency: 'GBP',
  lines: [
    {
      id: '00000000-0000-4000-8000-000000000901',
      category: 'Staff',
      year: 2026,
      quarter: null,
      plannedMinor: 420_000,
      contractedMinor: 420_000,
      actualMinor: 63_000,
    },
  ],
  totals: {
    plannedMinor: 420_000,
    contractedMinor: 420_000,
    actualMinor: 63_000,
    underspendMinor: 0,
  },
  closed: false,
  work: { startsOn: null, endsOn: null },
  agreedStart: null,
  history: [
    {
      periodEnd: '2026-11-30',
      reportedAt: '2026-12-01T10:00:00.000Z',
      replacedFrom: null,
      actualMinor: 63_000,
      committedMinor: 420_000,
      lines: [
        {
          category: 'Staff',
          year: 2026,
          quarter: null,
          committedMinor: 420_000,
          actualMinor: 63_000,
        },
      ],
    },
  ],
};

const figures = {
  indicators: [
    {
      frameworkId: '00000000-0000-4000-8000-000000000a01',
      id: '00000000-0000-4000-8000-000000000b01',
      name: 'People taking part',
      outcome: 'Better wellbeing',
      unit: 'people',
      unitLabel: '',
      currency: null,
      targets: [],
    },
  ],
  figures: [
    {
      id: '00000000-0000-4000-8000-000000000c01',
      frameworkId: '00000000-0000-4000-8000-000000000a01',
      indicatorId: '00000000-0000-4000-8000-000000000b01',
      applicationId: APPLICATION_ID,
      programmeId: '00000000-0000-4000-8000-000000000d01',
      reportId: null,
      report: null,
      periodStart: '2026-10-01',
      periodEnd: '2026-11-30',
      value: 42,
      note: '',
      state: 'queried',
      question: 'How many came back?',
      resultId: null,
      evidence: [],
      reportedAt: '2026-12-02T09:00:00.000Z',
      updatedAt: '2026-12-02T09:00:00.000Z',
    },
  ],
  closed: false,
};

function open(path: string, extra: object = {}) {
  stubApi({
    ...signedIn,
    ...applicationServer(awarded).handlers,
    [`GET ${base}/conversations`]: ok({ conversations: [], unreadCount: 0 }),
    [`GET ${base}/progress-reports`]: ok({
      reports: [
        report(1, { state: 'accepted', step: 'accepted', submittedAt: '2027-03-20T09:00:00.000Z' }),
        report(2, { state: 'returned', step: 'overdue', writable: true }),
        report(3),
      ],
    }),
    [`GET ${base}/agreement`]: ok(agreement()),
    [`GET ${base}/spend`]: ok(spend),
    [`GET ${base}/figures`]: ok(figures),
    [`GET ${base}/variation-requests`]: problem(404, 'Not found.'),
    [`GET ${base}/fellowship`]: problem(404, 'Not found.'),
    [`GET /portal/applications`]: ok({
      applications: [
        {
          id: APPLICATION_ID,
          round: awarded.round,
          organisation: awarded.organisation,
          status: 'awarded',
          updatedAt: awarded.updatedAt,
          submittedAt: awarded.submittedAt,
          closesAt: awarded.round.closesAt,
          outcome: awarded.outcome,
        },
      ],
    }),
    ...extra,
  });
  openPortal(path);
}

describe('the grant page', () => {
  it('says at the top that a fellowship ends early, and which reviews are called off', async () => {
    open(`${home}/grant`, {
      [`GET ${base}/fellowship`]: ok({
        fellowship: {
          title: 'Kelp and coastal light',
          host: null,
          startsOn: '2026-07-01',
          endsOn: '2026-08-01',
          firstEndsOn: '2027-06-30',
          timePercent: 100,
          cohort: '2026',
          standing: 'ended_early',
          expectedBackOn: null,
          people: [],
          reviews: [
            {
              title: 'Progress review',
              dueOn: '2026-10-01',
              heldOn: null,
              outcome: null,
              calledOff: true,
            },
          ],
          latestChange: {
            kind: 'early_end',
            effectiveOn: '2026-08-01',
            expectedBackOn: null,
            endsOnBefore: '2027-06-30',
            endsOnAfter: '2026-08-01',
          },
        },
      }),
    });
    const note = await screen.findByText('Your fellowship ends early, on 1 August 2026');
    const next = screen.getByRole('heading', { name: 'What to do next' });
    expect(note.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/It was due to end on 30 June 2027\./)).toBeTruthy();
    const reviews = screen.getByRole('list', { name: 'Progress reviews' });
    expect(within(reviews).getByText('Called off')).toBeTruthy();
    expect(within(reviews).getByText('Was due 1 October 2026')).toBeTruthy();
    expect(within(reviews).queryByText('To come')).toBeNull();
  });

  it('shows the award in figures, what is due, and everything sent with its date', async () => {
    open(`${home}/grant`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Your grant' })).toBeTruthy();

    const stats = await screen.findByRole('group', { name: 'Your grant in figures' });
    expect(within(stats).getByText('£8,500')).toBeTruthy();
    expect(within(stats).getByText('1 of 2 payments')).toBeTruthy();
    expect(within(stats).getByText('1 of 3')).toBeTruthy();

    const todo = screen.getByRole('list', { name: 'What to do next' });
    expect(within(todo).getByRole('link', { name: 'Quarter 2 report' })).toBeTruthy();
    expect(within(todo).getByText('Sent back to you')).toBeTruthy();
    // A report not due for a while is not yet something to do.
    expect(within(todo).queryByRole('link', { name: 'Quarter 3 report' })).toBeNull();
    expect(
      within(todo).getByRole('link', {
        name: "Answer the funder's question about People taking part",
      }),
    ).toBeTruthy();

    const reports = screen.getByRole('list', { name: 'Progress reports' });
    expect(within(reports).getByText('Due 28 March 2027. Sent 20 March 2027')).toBeTruthy();
    expect(within(reports).getByText('Accepted')).toBeTruthy();

    expect(screen.getByText('Paid 3 November 2026, due 1 November 2026')).toBeTruthy();
    expect(screen.getByText('Due 1 May 2027')).toBeTruthy();
    expect(screen.getByText('Paid')).toBeTruthy();
    expect(screen.getByText('accepted 22 October 2026.', { exact: false })).toBeTruthy();

    expect(screen.getByRole('figure', { name: 'Spent so far, against the plan' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Report your spending' })).toBeTruthy();

    expect(screen.getByText('People taking part: 42')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See your application' })).toHaveProperty(
      'pathname',
      `/northfield/applications/${APPLICATION_ID}/sent`,
    );
  });

  it('asks for a condition that holds back a payment, and says which payment (#890)', async () => {
    const condition = (n: number, title: string, change: object) => ({
      id: `00000000-0000-4000-8000-000000000e1${String(n)}`,
      title,
      reportId: null,
      state: 'open',
      payment: { number: 2, dueOn: '2027-05-01', amountMinor: 425_000 },
      report: null,
      ...change,
    });
    open(`${home}/grant`, {
      [`GET ${base}/progress-reports`]: ok({ reports: [] }),
      [`GET ${base}/agreement`]: ok(
        agreement({
          conditions: [
            condition(1, 'Planning permission', {}),
            condition(2, 'Bank details', { state: 'met' }),
            condition(3, 'First figures', {
              payment: { number: 1, dueOn: '2026-11-01', amountMinor: 425_000 },
            }),
            condition(4, 'A signed lease', { payment: null }),
          ],
        }),
      ),
      [`GET ${base}/spend`]: problem(404, 'Not found.'),
      [`GET ${base}/figures`]: problem(404, 'Not found.'),
    });
    const todo = await screen.findByRole('list', { name: 'What to do next' });
    // Not the one that is met, nor the one whose payment has been made.
    expect(
      within(todo)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Planning permission', 'A signed lease']);
    expect(within(todo).getByText('Holds back payment 2, £4,250 due 1 May 2027')).toBeTruthy();
    expect(within(todo).getByText('Holds back every payment')).toBeTruthy();
    expect(screen.queryByText(/Nothing is waiting for you/)).toBeNull();
  });

  it('leaves out the parts the funder does not use, and says when nothing is waiting', async () => {
    open(`${home}/grant`, {
      [`GET ${base}/progress-reports`]: ok({ reports: [] }),
      [`GET ${base}/agreement`]: ok(agreement({ agreement: null, conditions: [], payments: [] })),
      [`GET ${base}/spend`]: problem(404, 'Not found.'),
      [`GET ${base}/figures`]: problem(404, 'Not found.'),
    });
    expect(
      await screen.findByText(
        'Nothing is waiting for you. We will email you when the funder asks for something.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Progress reports' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Payments' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Spending' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Figures' })).toBeNull();
  });

  it('does not say that nothing is waiting when a part could not be read, and tries again', async () => {
    let down = true;
    open(`${home}/grant`, {
      [`GET ${base}/progress-reports`]: () => (down ? problem(500, 'Down.') : ok({ reports: [] })),
      [`GET ${base}/agreement`]: ok(agreement({ agreement: null, conditions: [], payments: [] })),
      [`GET ${base}/spend`]: problem(404, 'Not found.'),
      [`GET ${base}/figures`]: problem(404, 'Not found.'),
    });
    expect(await screen.findByText('Some of this page did not load')).toBeTruthy();
    expect(screen.queryByText(/Nothing is waiting for you/)).toBeNull();

    down = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Nothing is waiting for you/)).toBeTruthy();
    expect(screen.queryByText('Some of this page did not load')).toBeNull();
  });

  it('says when the grantee’s bank sent a payment back, to be paid again (#285)', async () => {
    open(`${home}/grant`, {
      [`GET ${base}/agreement`]: ok(
        agreement({
          payments: [
            { dueOn: '2026-11-01', amountMinor: 425_000, paid: false, cameBackOn: '2026-11-06' },
          ],
        }),
      ),
    });
    expect(await screen.findByText('Your bank sent it back')).toBeTruthy();
    expect(
      screen.getByText(
        'Your bank sent it back on 6 November 2026. It will be paid again. If your bank details have changed, tell the funder.',
      ),
    ).toBeTruthy();
  });

  it('puts an agreement waiting to be accepted first in what to do', async () => {
    open(`${home}/grant`, {
      [`GET ${base}/agreement`]: ok(
        agreement({
          agreement: {
            terms: 'Spend it on the project.',
            state: 'offered',
            offeredAt: '2026-10-20T09:00:00.000Z',
            acceptedAt: null,
          },
        }),
      ),
    });
    const todo = await screen.findByRole('list', { name: 'What to do next' });
    expect(within(todo).getAllByRole('link')[0]?.textContent).toBe('Accept your grant agreement');
  });
});

describe('the ways to the grant page', () => {
  it('is the first way on from an awarded application, counting what is waiting', async () => {
    open(home);
    expect(await screen.findByRole('link', { name: 'Your grant, 1 to do' })).toHaveProperty(
      'pathname',
      `/northfield/applications/${APPLICATION_ID}/grant`,
    );
    expect(screen.getByRole('link', { name: 'See your application' })).toHaveProperty(
      'pathname',
      `/northfield/applications/${APPLICATION_ID}/sent`,
    );
  });

  it('is on the award’s card in the list of applications, beside what was sent', async () => {
    open('/northfield/applications');
    const name = 'Community Spaces Fund, Spring 2027';
    expect(
      await screen.findByRole('link', {
        name: new RegExp(`^Your grant(, \\d+ to do)?, for ${name}$`),
      }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: `See your application for ${name}` })).toHaveProperty(
      'pathname',
      `/northfield/applications/${APPLICATION_ID}/sent`,
    );
  });

  it('is offered from the outcome', async () => {
    open(`${home}/outcome`);
    expect(await screen.findByRole('link', { name: /^Your grant/ })).toBeTruthy();
  });
});
