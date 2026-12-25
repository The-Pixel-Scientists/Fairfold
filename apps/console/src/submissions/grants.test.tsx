// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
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

/** What a grant's page reads, for the grant made on `one`. */
function grantStubs() {
  const base = `/console/submissions/${one.id}`;
  return {
    [`GET ${base}`]: ok(one),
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
    const payments = screen.getByRole('table', { name: 'Payment schedule' });
    expect(within(payments).getByText('Paid')).toBeTruthy();
    expect(within(payments).getByText('14 December 2026')).toBeTruthy();
    expect(within(payments).getByText('Scheduled')).toBeTruthy();
    // One in the menu, one in the breadcrumbs.
    expect(screen.getAllByRole('link', { name: 'Grants' })).toHaveLength(2);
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
