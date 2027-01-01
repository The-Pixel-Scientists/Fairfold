// SPDX-License-Identifier: AGPL-3.0-or-later

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import * as fixtures from '../finder/fixtures.ts';
import { SESSION, ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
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
    updatedAt: '2026-10-01T09:00:00.000Z',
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
  currency: 'GBP',
  awardMinor: 1_000_000,
  paidMinor: 400_000,
  remainingMinor: 600_000,
  nextPayment: { dueOn: '2027-10-01', amountMinor: 600_000 },
  nextReport: { dueOn: '2027-03-31', title: 'Half-year report', late: false },
  reportsLate: 0,
  officer: { membershipId: uuid(700), name: 'Ada Reed' },
  decidedAt: '2026-11-20T10:00:00.000Z',
  custom: {},
  ...change,
});

const register = (grants: ReturnType<typeof grant>[]) => ({
  currency: 'GBP',
  missingRates: [],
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
  fields: [],
});

const submission = (n: number, decision: { outcome: string; released: boolean } | null) => ({
  id: uuid(800 + n),
  programme: { id: uuid(300), title: 'Community Fund' },
  round: { id: uuid(301), title: `Round ${String(n)}` },
  stage: { id: uuid(302), name: 'Assessment' },
  organisation: { id: ORGANISATION, name: 'Riverside Trust' },
  status: 'submitted',
  submittedAt: '2026-10-01T09:00:00.000Z',
  late: false,
  eligibility: 'eligible',
  decision,
});

const applications = {
  submissions: [
    submission(1, null),
    submission(2, { outcome: 'accepted', released: true }),
    submission(3, { outcome: 'declined', released: false }),
  ],
  total: 3,
  nextCursor: null,
};

const page = `/northfield/crm/organisations/${ORGANISATION}`;
const recordKey = `GET /console/crm/organisations/${ORGANISATION}`;
const timelineKey = `GET /console/crm/parties/${ORGANISATION}/timeline`;
const grantsKey = `GET /console/grants?organisation=${ORGANISATION}&sort=decided`;
const submissionsKey = `GET /console/submissions?organisationId=${ORGANISATION}`;

describe("an organisation's record in CRM", () => {
  it('shows its funding at a glance, its grants and its applications, each linking to its page', async () => {
    const sent = stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [grantsKey]: ok(
        register([
          grant(1),
          grant(2, {
            status: 'closed',
            // Half past midnight on 2 June in a British summer: 1 June in UTC.
            decidedAt: '2026-06-01T23:30:00.000Z',
            reportsLate: 1,
            nextReport: { dueOn: '2026-09-30', title: 'End of grant report', late: true },
          }),
        ]),
      ),
      [submissionsKey]: ok(applications),
    });
    openConsole(page);

    const glance = await screen.findByRole('group', { name: 'Funding at a glance' });
    expect(glance.textContent).toContain(
      'Success rate50%1 of 2 decided funded, from 3 applications',
    );
    expect(glance.textContent).toContain('Awarded£20,0002 grants, 1 live');
    expect(glance.textContent).toContain('Paid£5,00025% of the awards');
    expect(glance.textContent).toContain('Still to pay£15,000£6,000 due in the next 90 days');

    const panel = screen.getByRole('region', { name: 'Grants' });
    const table = within(panel).getByRole('table', { name: 'Grants to this organisation' });
    const [first, second] = within(table).getAllByRole('row').slice(1);
    expect(first?.textContent).toContain('Community FundAutumn 2026, decided 20 November 2026');
    expect(within(second as HTMLElement).getByText('1 late')).toBeTruthy();
    // The day the decision was made where the organisation is, not the day in UTC.
    expect(second?.textContent).toContain(', decided 2 June 2026');
    expect(
      within(table).getAllByRole('link', { name: 'Community Fund' })[0]?.getAttribute('href'),
    ).toBe(`/northfield/grants/${uuid(501)}`);
    expect(
      within(panel).getByRole('link', { name: 'Open in the register' }).getAttribute('href'),
    ).toBe(`/northfield/grants?organisation=${ORGANISATION}`);

    const applied = screen.getByRole('region', { name: 'Applications' });
    const rows = within(applied).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Ready to move on') as string,
      expect.stringContaining('Decision sent: Accepted') as string,
      expect.stringContaining('Send the decision (Declined) to the applicant') as string,
    ]);
    expect(
      within(applied).getByRole('link', { name: 'Open in submissions' }).getAttribute('href'),
    ).toBe(`/northfield/submissions?organisationId=${ORGANISATION}`);
    // The summary and the panels share one read.
    expect(sent.filter((request) => request.key === grantsKey)).toHaveLength(1);
    expect(sent.filter((request) => request.key === submissionsKey)).toHaveLength(1);
  });

  it('says that the offer of a grant it is a partner on was withdrawn (#1207)', async () => {
    const partnership = (n: number, change: Record<string, unknown> = {}) => ({
      partnerId: uuid(900 + n),
      role: 'delivery_partner',
      currency: 'GBP',
      shareMinor: null,
      submission: {
        id: uuid(800 + n),
        lead: { id: uuid(950), name: 'Mill Lane Trust' },
        programme: { id: uuid(300), title: 'Community Fund' },
        round: { id: uuid(301), title: 'Autumn 2026' },
        awardMinor: 1_000_000,
        ...change,
      },
    });
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [grantsKey]: ok(register([])),
      [submissionsKey]: ok(applications),
      [`GET /console/partnerships?organisation=${ORGANISATION}`]: ok({
        partnerships: [partnership(1), partnership(2, { offerWithdrawn: true })],
      }),
    });
    openConsole(page);

    const panel = await screen.findByRole('region', { name: 'Partner on' });
    const [standing, withdrawn] = within(panel).getAllByRole('row').slice(1);
    expect(standing?.textContent).toContain('£10,000');
    expect(withdrawn?.textContent).toContain('Offer withdrawn');
    expect(withdrawn?.textContent).not.toContain('£10,000');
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
    expect(sent.some((request) => request.key.startsWith('GET /console/submissions'))).toBe(false);
  });

  it('adds nothing for an organisation with no grants', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [grantsKey]: ok(register([])),
      [submissionsKey]: ok({ submissions: [], total: 0, nextCursor: null }),
    });
    openConsole(page);

    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Funding at a glance' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Grants' })).toBeNull();
  });

  it('shows how our bids to it have gone, and nothing where it is not a funder of ours', async () => {
    const key = `GET /console/bid-manager/organisations/${ORGANISATION}`;
    const handlers = {
      [SESSION]: ok(
        consoleSession({ modules: ['crm', 'finder'], roles: ['programme_manager', 'bid_manager'] }),
      ),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
    };
    const { funder } = fixtures;
    const found = {
      funders: [{ id: funder.id, name: funder.name }],
      openBids: 2,
      won: 1,
      lost: 0,
      wonMinor: 800_000,
      currency: 'GBP',
      missingRates: [],
      bids: funder.bids,
    };
    stubApi({ ...handlers, [key]: ok(found) });
    openConsole(page);
    const panel = within(await screen.findByRole('region', { name: 'Our bids to them' }));
    expect(panel.getByRole('link', { name: 'Open in Bid Manager' }).getAttribute('href')).toBe(
      `/northfield/bid-manager/funders/${funder.id}`,
    );
    expect(panel.getByText('£8k')).toBeTruthy();
    expect(panel.getAllByRole('row')).toHaveLength(1 + funder.bids.length);
    cleanup();

    const sent = stubApi({
      ...handlers,
      [key]: problem(404, 'Not found.'),
    });
    openConsole(page);
    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    await waitFor(() => {
      expect(sent.some((request) => request.key === key)).toBe(true);
      expect(screen.queryByText('Loading our bids to them')).toBeNull();
    });
    expect(screen.queryByRole('region', { name: 'Our bids to them' })).toBeNull();
  });

  it('lists the due diligence checks kept on it, with their age', async () => {
    const now = Date.now();
    const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['crm', 'assure'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [`GET /console/organisations/${ORGANISATION}/lookups`]: ok({
        snapshots: [
          {
            id: uuid(40),
            registry: 'charity_commission',
            identifier: '1234567',
            fetchedAt: daysAgo(45),
            downloadedOn: null,
            outcome: 'found',
            details: {
              status: 'registered',
              registeredName: 'Riverside Trust',
              registeredAddress: null,
              registeredOn: '1998-04-01',
              removedOn: null,
              accounts: null,
              accountsOverdue: true,
              officerCount: 4,
            },
          },
        ],
        neverLookedUp: [],
        notSetUp: [],
      }),
      [`GET /console/parties/${ORGANISATION}/screening-runs`]: ok({
        runs: [],
        matches: { open: 0, needsInformation: 0, confirmed: 0, cleared: 0 },
      }),
      [`GET /console/screening-matches?status=open&partyId=${ORGANISATION}`]: ok({
        matches: [],
        nextCursor: null,
      }),
      [`GET /console/visits?organisationId=${ORGANISATION}`]: ok({ visits: [], nextCursor: null }),
    });
    openConsole(page);

    const panel = await screen.findByRole('region', { name: 'Due diligence' });
    const rows = within(panel)
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.textContent);
    expect(rows).toEqual([
      'Charity Commission 1234567RegisteredAccounts overdueOut of date45 days ago',
      'Sanctions screeningNever screenedNever',
      'Monitoring visitNone recordedNever',
    ]);
    expect(within(panel).getByRole('link', { name: 'Registry details' }).getAttribute('href')).toBe(
      `/northfield/assure/organisations/${ORGANISATION}`,
    );
  });

  it('starts screening at a click, and shows the run as under way', async () => {
    const user = userEvent.setup();
    const run = {
      id: uuid(41),
      partyId: ORGANISATION,
      trigger: 'on_demand',
      status: 'queued',
      list: null,
      namesScreened: 0,
      matchesRaised: 0,
      startedAt: new Date().toISOString(),
      completedAt: null,
    };
    let runs: unknown[] = [];
    const sent = stubApi({
      [SESSION]: ok(
        consoleSession({
          modules: ['crm', 'assure'],
          roles: ['programme_manager', 'due_diligence_officer'],
        }),
      ),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [`GET /console/organisations/${ORGANISATION}/lookups`]: ok({
        snapshots: [],
        neverLookedUp: [],
        notSetUp: [],
      }),
      [`GET /console/parties/${ORGANISATION}/screening-runs`]: () =>
        ok({ runs, matches: { open: 0, needsInformation: 0, confirmed: 0, cleared: 0 } }),
      [`POST /console/parties/${ORGANISATION}/screening-runs`]: () => {
        runs = [run];
        return { status: 201, body: run };
      },
      [`GET /console/screening-matches?status=open&partyId=${ORGANISATION}`]: ok({
        matches: [],
        nextCursor: null,
      }),
      [`GET /console/visits?organisationId=${ORGANISATION}`]: ok({ visits: [], nextCursor: null }),
    });
    openConsole(page);

    const panel = await screen.findByRole('region', { name: 'Due diligence' });
    expect(panel.textContent).toContain('Never screened');
    await user.click(within(panel).getByRole('button', { name: 'Screen now' }));

    expect(await screen.findByText(/Screening has started/)).toBeTruthy();
    expect(await screen.findByText('Under way')).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('POST'))).toHaveLength(1);
  });
});

const PERSON = uuid(2);

const personRecord = {
  state: 'current',
  status: 'active',
  person: {
    id: PERSON,
    givenName: 'Sam',
    familyName: 'Patel',
    email: 'sam@example.org',
    phone: null,
    organisations: [],
    updatedAt: '2026-10-01T09:00:00.000Z',
    consents: [],
  },
  lists: [],
  externalReferences: [],
  timeline: { interactions: 0, latestAt: null },
};

describe("a person's record in CRM", () => {
  const personKey = `GET /console/crm/people/${PERSON}`;
  const personTimelineKey = `GET /console/crm/parties/${PERSON}/timeline`;
  const appliedKey = `GET /console/submissions?applicantPersonId=${PERSON}`;

  it('shows the applications they made, with their figures, linking to the list', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [personKey]: ok(personRecord),
      [personTimelineKey]: ok({ interactions: [], nextCursor: null }),
      [appliedKey]: ok(applications),
    });
    openConsole(`/northfield/crm/people/${PERSON}`);

    const panel = await screen.findByRole('region', { name: 'Applications made' });
    const glance = within(panel).getByRole('group', { name: 'Applications at a glance' });
    expect(glance.textContent).toContain('Applications3For 1 organisation');
    expect(glance.textContent).toContain('Funded150% of 2 decided');
    const rows = within(panel).getAllByRole('row').slice(1);
    expect(rows[0]?.textContent).toContain('Community FundRound 1Riverside Trust');
    expect(
      within(panel).getByRole('link', { name: 'Open in submissions' }).getAttribute('href'),
    ).toBe(`/northfield/submissions?applicantPersonId=${PERSON}`);
  });

  it('shows nothing of grants for someone who made no applications', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['grants', 'crm'] })),
      [personKey]: ok(personRecord),
      [personTimelineKey]: ok({ interactions: [], nextCursor: null }),
      [appliedKey]: ok({ submissions: [], total: 0, nextCursor: null }),
    });
    openConsole(`/northfield/crm/people/${PERSON}`);
    await screen.findByRole('heading', { name: 'Sam Patel', level: 1 });
    expect(screen.queryByRole('region', { name: 'Applications made' })).toBeNull();
  });
});

describe("the funder's own fields on an organisation", () => {
  const region = {
    key: 'region',
    label: 'Region',
    help: '',
    type: 'select',
    records: ['organisation'],
    classification: 'internal',
    options: [
      { key: 'north', label: 'North' },
      { key: 'south', label: 'South' },
    ],
  };
  const founded = { ...region, key: 'founded', label: 'Founded', type: 'date', options: [] };
  const fieldsKey = `GET /console/organisations/${ORGANISATION}/fields`;
  const saveKey = `PUT /console/organisations/${ORGANISATION}/fields`;

  it('shows each with its value, and changes them in place', async () => {
    const user = userEvent.setup();
    let values: unknown = { founded: '1998-04-01' };
    const fields = () => ok({ fields: [region, founded], values, currency: 'GBP' });
    const sent = stubApi({
      [SESSION]: ok(consoleSession({ modules: ['crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [fieldsKey]: fields,
      [saveKey]: (body) => {
        values = { ...(values as object), ...(body as { values: object }).values };
        return fields();
      },
    });
    openConsole(page);

    const panel = await screen.findByRole('region', { name: 'Further details' });
    expect(panel.textContent).toContain('RegionNot recorded');
    expect(panel.textContent).toContain('Founded1 April 1998');

    await user.click(within(panel).getByRole('button', { name: /^Change/ }));
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Region' }), 'south');
    await user.click(within(panel).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Further details saved.')).toBeTruthy();
    // Only what was changed is sent, so the rest stays as it is (#1153).
    expect(sent.find(({ key }) => key === saveKey)?.body).toEqual({ values: { region: 'south' } });
    const after = await screen.findByRole('region', { name: 'Further details' });
    expect(after.textContent).toContain('RegionSouth');
    // The record's own form goes on from the copy this save left, not the one before it.
    expect(sent.filter(({ key }) => key === recordKey).length).toBeGreaterThan(1);
  });

  it('shows nothing when the funder has no fields for organisations', async () => {
    stubApi({
      [SESSION]: ok(consoleSession({ modules: ['crm'] })),
      [recordKey]: ok(record),
      [timelineKey]: ok({ interactions: [], nextCursor: null }),
      [fieldsKey]: ok({ fields: [], values: {}, currency: 'GBP' }),
    });
    openConsole(page);
    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Further details' })).toBeNull();
  });
});
