// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SESSION, ok } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ORGANISATION = uuid(1);

const record = {
  state: 'current',
  status: 'active',
  organisation: {
    id: ORGANISATION,
    name: 'Riverside Trust',
    legalForm: 'registered_charity',
    identifiers: [],
    registeredAddress: {
      line1: '1 Mill Lane',
      line2: null,
      town: 'Northfield',
      postcode: 'NF1 3QR',
      countryCode: 'GB',
    },
    website: null,
    contacts: [],
  },
  lists: [],
  externalReferences: [],
  timeline: { interactions: 0, latestAt: '2026-11-02T10:00:00.000Z' },
};

const grant = (n: number, change: Record<string, unknown> = {}) => ({
  id: uuid(500 + n),
  organisation: { id: ORGANISATION, name: 'Riverside Trust' },
  programme: { id: uuid(300), title: 'Community Fund' },
  round: { id: uuid(301), title: 'Autumn 2026' },
  status: 'live',
  awardMinor: 1_000_000,
  paidMinor: 400_000,
  remainingMinor: 600_000,
  nextPayment: { dueOn: '2027-10-01', amountMinor: 600_000 },
  nextReport: { dueOn: '2027-03-31', title: 'Half-year report', late: false },
  reportsLate: 0,
  officer: { membershipId: uuid(700), name: 'Ada Reed' },
  decidedAt: '2026-11-20T10:00:00.000Z',
  ...change,
});

const register = (grants: ReturnType<typeof grant>[]) => ({
  currency: 'GBP',
  totals: {
    grants: grants.length,
    live: 1,
    awardedMinor: 2_000_000,
    paidMinor: 500_000,
    remainingMinor: 1_500_000,
    dueSoonMinor: 600_000,
    reportsLate: 1,
  },
  grants,
  page: 1,
  pages: 1,
  programmes: [{ id: uuid(300), title: 'Community Fund' }],
});

const page = `/northfield/crm/organisations/${ORGANISATION}`;
const recordKey = `GET /console/crm/organisations/${ORGANISATION}`;
const timelineKey = `GET /console/crm/parties/${ORGANISATION}/timeline`;
const grantsKey = `GET /console/grants?organisation=${ORGANISATION}&sort=decided`;

describe("an organisation's record in CRM", () => {
  it('shows its funding at a glance and its grants, each linking to the grant', async () => {
    const sent = stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [grantsKey]: ok(
        register([
          grant(1),
          grant(2, {
            status: 'closed',
            reportsLate: 1,
            nextReport: { dueOn: '2026-09-30', title: 'End of grant report', late: true },
          }),
        ]),
      ),
    });
    openConsole(page);

    const glance = await screen.findByRole('group', { name: 'Funding at a glance' });
    expect(glance.textContent).toContain('Grants21 live');
    expect(glance.textContent).toContain('Paid£5,00025% of the awards');
    expect(glance.textContent).toContain('Still to pay£15,000£6,000 due in the next 90 days');

    const panel = screen.getByRole('region', { name: 'Grants' });
    const table = within(panel).getByRole('table', { name: 'Grants to this organisation' });
    const [first, second] = within(table).getAllByRole('row').slice(1);
    expect(first?.textContent).toContain('Community FundAutumn 2026, decided 20 November 2026');
    expect(within(second as HTMLElement).getByText('1 late')).toBeTruthy();
    expect(
      within(table).getAllByRole('link', { name: 'Community Fund' })[0]?.getAttribute('href'),
    ).toBe(`/northfield/grants/${uuid(501)}`);
    expect(
      within(panel).getByRole('link', { name: 'Open in the register' }).getAttribute('href'),
    ).toBe(`/northfield/grants?organisation=${ORGANISATION}`);
    // The summary and the panel share one read.
    expect(sent.filter((request) => request.key === grantsKey)).toHaveLength(1);
  });

  it('adds nothing, and asks nothing, while grants is off for the funder', async () => {
    const sent = stubApi({
      [SESSION]: ok(consoleSession({ modules: ['crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
    });
    openConsole(page);

    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Funding at a glance' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Grants' })).toBeNull();
    expect(sent.some((request) => request.key.startsWith('GET /console/grants'))).toBe(false);
  });

  it('adds nothing for an organisation with no grants', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [grantsKey]: ok(register([])),
    });
    openConsole(page);

    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Funding at a glance' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Grants' })).toBeNull();
  });
});
