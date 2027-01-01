// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router, SessionProvider } from '@pixel-scientists/ui';
import type { RouteDefinition, SessionData } from '@pixel-scientists/ui';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AddOrganisationPage, AddPersonPage } from './AddRecordPage.tsx';
import { forget } from './search.ts';
import { instantIn, localNow } from './Timeline.tsx';
import OrganisationPage from './OrganisationPage.tsx';
import PersonPage from './PersonPage.tsx';
import SearchPage from './SearchPage.tsx';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const northfield = {
  id: id(900),
  tenant: { slug: 'northfield', name: 'Northfield Foundation' },
};

function session(overrides: Partial<SessionData> & { modules?: string[] } = {}): SessionData {
  return {
    mfa: 'complete',
    expiresAt: '2099-01-01T00:00:00.000Z',
    user: { email: 'ada@example.org' },
    permissions: ['crm.records.read'],
    activeMembership: northfield,
    memberships: [northfield],
    modules: ['crm'],
    ...overrides,
  };
}

const routes: readonly RouteDefinition[] = [
  { path: '/crm', title: 'Records', component: SearchPage },
  {
    path: '/crm/organisations/:organisationId',
    title: 'Organisation',
    component: OrganisationPage,
  },
  { path: '/crm/people/:personId', title: 'Person', component: PersonPage },
  { path: '/crm/add-organisation', title: 'Add an organisation', component: AddOrganisationPage },
  { path: '/crm/add-person', title: 'Add a person', component: AddPersonPage },
];

type Handler = (body: unknown) => { status: number; body?: unknown };

/** What the search page opens on before a search; answered for every test and not counted as sent. */
const opening: Record<string, { status: number; body?: unknown }> = {
  'GET /console/crm/overview': {
    status: 200,
    body: {
      organisations: 0,
      people: 0,
      recentlyOpened: [],
      recentlyChanged: [],
      myLists: [],
      mySegments: [],
    },
  },
  'GET /console/organisation-change-requests?state=pending': {
    status: 200,
    body: { requests: [], pending: 0 },
  },
};

/** Answers fetch for the keys given and records every request, so nothing unexpected is sent. */
function stubFetch(handlers: Record<string, Handler | { status: number; body?: unknown }>) {
  const sent: { key: string; body: unknown; headers: Record<string, string> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      const key = `${init.method ?? 'GET'} ${url.replace(/^\/api/, '')}`;
      const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      const opened = opening[key];
      if (opened !== undefined && handlers[key] === undefined) {
        return Promise.resolve(
          new Response(JSON.stringify(opened.body), {
            status: opened.status,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      sent.push({ key, body, headers: init.headers as Record<string, string> });
      const handler = handlers[key];
      if (handler === undefined) return Promise.reject(new Error(`Unexpected request: ${key}`));
      const reply = typeof handler === 'function' ? handler(body) : handler;
      return Promise.resolve(
        new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
          status: reply.status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
  return sent;
}

function open(path: string, signedIn: SessionData = session()) {
  window.history.replaceState(null, '', path);
  return render(
    <SessionProvider load={() => Promise.resolve(signedIn)} signOut={() => Promise.resolve()}>
      <Router routes={routes} />
    </SessionProvider>,
  );
}

const address = {
  line1: '1 Mill Lane',
  line2: null,
  town: 'Northfield',
  postcode: 'NF1 3QR',
  countryCode: 'GB',
};

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  forget();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('search', () => {
  const page = {
    results: [
      {
        id: id(1),
        kind: 'organisation',
        label: 'Riverside Trust',
        status: 'active',
        verification: 'verified',
      },
      {
        id: id(2),
        kind: 'organisation',
        label: 'Riverside Club',
        status: 'active',
        verification: 'claimed',
      },
      { id: id(3), kind: 'person', label: 'Erased', status: 'erased', verification: 'none' },
    ],
    nextCursor: null,
  };

  it('sends the term in the body, never in the address, and says what each result is in words', async () => {
    const sent = stubFetch({ 'POST /console/crm/search': { status: 200, body: page } });
    const user = userEvent.setup();
    open('/crm');

    await user.type(await screen.findByRole('searchbox'), 'Riverside');
    await user.click(screen.getByRole('button', { name: 'Search records' }));

    const table = await screen.findByRole('table', { name: 'Search results' });
    expect(sent).toMatchObject([
      { key: 'POST /console/crm/search', body: { term: 'Riverside', limit: 25 } },
    ]);
    expect(window.location.href).not.toContain('Riverside');
    expect(JSON.stringify(window.history.state)).not.toContain('Riverside');
    expect(document.title).not.toContain('Riverside');
    expect(within(table).getByText('Verified')).toBeTruthy();
    expect(within(table).getByText('Unverified')).toBeTruthy();
    expect(within(table).getByRole('link', { name: 'Riverside Trust' }).getAttribute('href')).toBe(
      `/crm/organisations/${id(1)}`,
    );
    expect(within(table).getByText('Erased person')).toBeTruthy();
    expect(within(table).queryByRole('link', { name: /Erased/ })).toBeNull();
    expect(screen.getByText('3 results')).toBeTruthy();
  });

  it('asks for the results in the order of the heading pressed, and starts new words with the best match', async () => {
    const sent = stubFetch({ 'POST /console/crm/search': { status: 200, body: page } });
    const user = userEvent.setup();
    open('/crm');
    await user.type(await screen.findByRole('searchbox'), 'Riverside');
    await user.click(screen.getByRole('button', { name: 'Search records' }));

    const table = await screen.findByRole('table', { name: 'Search results' });
    const name = within(table).getByRole('columnheader', { name: 'Name' });
    expect(name.getAttribute('aria-sort')).toBeNull();
    await user.click(within(name).getByRole('button'));
    await waitFor(() => {
      expect(name.getAttribute('aria-sort')).toBe('ascending');
    });
    await user.click(within(name).getByRole('button'));
    await waitFor(() => {
      expect(name.getAttribute('aria-sort')).toBe('descending');
    });
    await user.click(screen.getByRole('button', { name: 'Search records' }));
    await waitFor(() => {
      expect(name.getAttribute('aria-sort')).toBeNull();
    });
    expect(sent.map(({ body }) => body)).toEqual([
      { term: 'Riverside', limit: 25 },
      { term: 'Riverside', sort: 'name', limit: 25 },
      { term: 'Riverside', sort: 'name', dir: 'desc', limit: 25 },
      { term: 'Riverside', limit: 25 },
    ]);
  });

  it('says what to do when nothing matches, and shows the problem when the term is too short', async () => {
    stubFetch({
      'POST /console/crm/search': (body) =>
        (body as { term: string }).term === 'a'
          ? {
              status: 422,
              body: {
                type: 'about:blank',
                title: 'Problem',
                status: 422,
                detail: 'Check the search.',
                requestId: 'req',
                errors: [{ field: 'body.term', message: 'Enter at least 2 characters.' }],
              },
            }
          : { status: 200, body: { results: [], nextCursor: null } },
    });
    const user = userEvent.setup();
    open('/crm');

    await user.type(await screen.findByRole('searchbox'), 'a');
    await user.click(screen.getByRole('button', { name: 'Search records' }));
    expect(await screen.findAllByText('Enter at least 2 characters.')).not.toHaveLength(0);

    await user.type(screen.getByRole('searchbox'), 'b');
    await user.click(screen.getByRole('button', { name: 'Search records' }));
    expect(await screen.findByText('No records match your search')).toBeTruthy();
  });

  it('shows more results with the cursor and keeps what was already shown', async () => {
    const sent = stubFetch({
      'POST /console/crm/search': (body) =>
        (body as { cursor?: string }).cursor === undefined
          ? { status: 200, body: { results: page.results.slice(0, 1), nextCursor: 'abc' } }
          : { status: 200, body: { results: page.results.slice(1, 2), nextCursor: null } },
    });
    const user = userEvent.setup();
    open('/crm');

    await user.type(await screen.findByRole('searchbox'), 'Riverside');
    await user.click(screen.getByRole('button', { name: 'Search records' }));
    await user.click(await screen.findByRole('button', { name: 'Show more results' }));

    await waitFor(() => {
      expect(screen.getByText('2 results')).toBeTruthy();
    });
    expect(sent[1]?.body).toEqual({ term: 'Riverside', limit: 25, cursor: 'abc' });
    expect(screen.getByRole('link', { name: 'Riverside Trust' })).toBeTruthy();
  });

  it('puts the results back when you return from a record', async () => {
    stubFetch({ 'POST /console/crm/search': { status: 200, body: page } });
    const user = userEvent.setup();
    const { unmount } = open('/crm');
    await user.type(await screen.findByRole('searchbox'), 'Riverside');
    await user.click(screen.getByRole('button', { name: 'Search records' }));
    await user.click(await screen.findByRole('link', { name: 'Riverside Trust' }));
    unmount();

    const sent = stubFetch({});
    open('/crm');
    expect(await screen.findByRole('link', { name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('Riverside');
    expect(sent).toEqual([]);
  });
});

describe('organisation', () => {
  const record = {
    state: 'current',
    status: 'active',
    organisation: {
      id: id(1),
      name: 'Riverside Trust',
      legalForm: 'registered_charity',
      identifiers: [
        {
          id: id(70),
          scheme: 'GB-CHC',
          identifier: '1234567',
          verified: true,
          updatedAt: '2026-10-01T09:00:00.000Z',
        },
        {
          id: id(71),
          scheme: 'GB-COH',
          identifier: '01234567',
          verified: false,
          updatedAt: '2026-10-01T09:00:00.000Z',
        },
      ],
      registeredAddress: address,
      website: null,
      updatedAt: '2026-10-01T09:00:00.000Z',
      contacts: [
        {
          personId: id(2),
          givenName: 'Sam',
          familyName: 'Patel',
          email: 'sam@example.org',
          relationshipId: id(3),
          startsOn: null,
        },
      ],
    },
    lists: [],
    externalReferences: [],
    timeline: { interactions: 1, latestAt: '2026-11-02T10:00:00.000Z' },
  };
  const timeline = {
    interactions: [
      {
        id: id(10),
        kind: 'application_submitted',
        occurredAt: '2026-11-02T10:00:00.000Z',
        module: 'grants',
        source: { module: 'grants', entityType: 'grants.application', entityId: id(11) },
        summary: null,
        recordedBy: null,
        loggedEmailId: null,
        about: null,
      },
    ],
    nextCursor: null,
  };
  /** What the API adds for a member who may read applications. */
  const told = {
    interactions: [
      {
        ...timeline.interactions[0],
        about: {
          applicationId: id(11),
          title: 'Community Spaces Fund, Autumn 2026',
          outcome: null,
        },
      },
      {
        id: id(14),
        kind: 'decision_released',
        occurredAt: '2026-12-01T10:00:00.000Z',
        module: 'grants',
        source: { module: 'grants', entityType: 'grants.decision', entityId: id(15) },
        summary: null,
        recordedBy: null,
        loggedEmailId: null,
        about: {
          applicationId: id(11),
          title: 'Community Spaces Fund, Autumn 2026',
          outcome: 'accepted',
        },
      },
    ],
    nextCursor: null,
  };

  it('shows identifiers in words, contacts as links and a timeline item without a link it may not open', async () => {
    stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
    });
    open(`/crm/organisations/${id(1)}`);

    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    // The address names its country rather than showing the code it keeps.
    expect(screen.getByText('United Kingdom')).toBeTruthy();
    expect(screen.queryByText('GB')).toBeNull();
    const identifiers = screen.getByRole('table', { name: 'Identifiers of this organisation' });
    expect(within(identifiers).getByText('Verified')).toBeTruthy();
    expect(within(identifiers).getByText('Unverified')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sam Patel' }).getAttribute('href')).toBe(
      `/crm/people/${id(2)}`,
    );
    const timelineTable = await screen.findByRole('table', { name: 'Timeline of this record' });
    expect(within(timelineTable).getByText('Application submitted')).toBeTruthy();
    expect(within(timelineTable).queryByRole('link')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Value history' })).toBeNull();
  });

  it('shows relationships both ways, with dates and whether each is current', async () => {
    stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
      [`GET /console/crm/parties/${id(1)}/relationships`]: {
        status: 200,
        body: {
          relationships: [
            {
              id: id(80),
              kind: 'trustee',
              kindLabel: 'Trustee',
              side: 'to',
              other: { id: id(2), kind: 'person', name: 'Sam Patel' },
              startsOn: '2022-04-01',
              endsOn: null,
              current: true,
              updatedAt: '2026-11-02T10:00:00.000Z',
            },
            {
              id: id(81),
              kind: 'partner',
              kindLabel: 'Partner',
              side: 'from',
              other: { id: id(3), kind: 'organisation', name: 'Hillside Network' },
              startsOn: '2019-01-01',
              endsOn: '2021-12-31',
              current: false,
              updatedAt: '2026-11-02T10:00:00.000Z',
            },
          ],
        },
      },
      'GET /console/crm/relationship-kinds': {
        status: 200,
        body: {
          kinds: [
            { id: 'trustee', label: 'Trustee', from: 'person', shipped: true, archived: false },
            {
              id: 'partner',
              label: 'Partner',
              from: 'organisation',
              shipped: true,
              archived: false,
            },
          ],
        },
      },
    });
    open(`/crm/organisations/${id(1)}`);

    const table = await screen.findByRole('table', { name: 'Relationships of this record' });
    expect(within(table).getByRole('link', { name: 'Hillside Network' }).getAttribute('href')).toBe(
      `/crm/organisations/${id(3)}`,
    );
    expect(within(table).getByText('Since 1 April 2022')).toBeTruthy();
    expect(within(table).getByText('Current')).toBeTruthy();
    expect(within(table).getByText('Ended')).toBeTruthy();
    expect(within(table).getByText('Partner of')).toBeTruthy();
    // Changing relationships needs crm.records.manage.
    expect(screen.queryByRole('button', { name: 'Add relationship' })).toBeNull();
  });

  it('changes the dates of a relationship and stops offering a kind', async () => {
    const link = {
      id: id(80),
      kind: id(90),
      kindLabel: 'Founding member',
      side: 'from',
      other: { id: id(3), kind: 'organisation', name: 'Hillside Network' },
      startsOn: '2022-04-01',
      endsOn: '2025-12-31',
      current: false,
      updatedAt: '2026-11-02T10:00:00.000Z',
    };
    const own = {
      id: id(90),
      label: 'Founding member',
      from: 'any',
      shipped: false,
      archived: false,
    };
    const sent = stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
      [`GET /console/crm/parties/${id(1)}/relationships`]: {
        status: 200,
        body: { relationships: [link] },
      },
      'GET /console/crm/relationship-kinds': { status: 200, body: { kinds: [own] } },
      [`PUT /console/crm/parties/${id(1)}/relationships/${id(80)}/dates`]: {
        status: 200,
        body: { ...link, endsOn: null, current: true },
      },
      [`POST /console/crm/relationship-kinds/${id(90)}/archive`]: {
        status: 200,
        body: { ...own, archived: true },
      },
    });
    open(
      `/crm/organisations/${id(1)}`,
      session({ permissions: ['crm.records.read', 'crm.records.manage'] }),
    );
    const user = userEvent.setup();

    // It ended, so there is nothing to end, but its dates can be put right.
    await user.click(
      await screen.findByRole('button', {
        name: 'Change dates Founding member with Hillside Network',
      }),
    );
    expect(screen.queryByRole('button', { name: /^End/ })).toBeNull();
    const dates = await screen.findByRole('dialog', { name: 'Change dates' });
    await user.clear(within(dates).getByLabelText('Ended'));
    await user.click(within(dates).getByRole('button', { name: 'Save dates' }));
    expect(
      await screen.findByText('Dates changed: Founding member, Hillside Network.'),
    ).toBeTruthy();
    const put = sent.find(({ key }) => key.startsWith('PUT'));
    expect(put?.body).toEqual({ startsOn: '2022-04-01', endsOn: null });
    expect(put?.headers['Opened-At']).toBe(link.updatedAt);

    // Sent with nothing chosen, the add form says so on the field and goes to it.
    await user.click(screen.getByRole('button', { name: 'Add relationship' }));
    const add = await screen.findByRole('dialog', { name: 'Add a relationship' });
    await user.click(within(add).getByRole('button', { name: 'Add relationship' }));
    const kindField = within(add).getByRole('combobox', { name: 'Kind of relationship' });
    expect(within(add).getByText('Choose a kind of relationship.')).toBeTruthy();
    expect(kindField.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(kindField);
    await user.selectOptions(kindField, 'Founding member');
    await user.click(within(add).getByRole('button', { name: 'Add relationship' }));
    expect(within(add).getByRole('alert').textContent).toBe('Choose the organisation.');
    expect(document.activeElement).toBe(
      within(add).getByRole('searchbox', { name: 'Organisation' }),
    );
    await user.click(within(add).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Stop offering a kind' }));
    const stop = await screen.findByRole('dialog', { name: 'Stop offering a kind' });
    await user.click(within(stop).getByRole('button', { name: 'Stop offering it' }));
    expect(within(stop).getByText('Choose the kind to stop offering.')).toBeTruthy();
    await user.selectOptions(within(stop).getByLabelText('Your kinds'), 'Founding member');
    await user.click(within(stop).getByRole('button', { name: 'Stop offering it' }));
    expect(await screen.findByText('No longer offered: Founding member.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop offering a kind' })).toBeNull();
    // The link keeps its kind.
    expect(screen.getByText('Founding member of')).toBeTruthy();
  });

  it('says what an application and a decision were about, and links both to the application (#732)', async () => {
    stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: told },
    });
    open(
      `/crm/organisations/${id(1)}`,
      session({
        permissions: ['crm.records.read', 'grants.applications.read'],
        modules: ['crm', 'grants'],
        wording: [{ key: 'outcome.accepted', text: 'Funded' }],
      }),
    );
    const links = await screen.findAllByRole('link', { name: 'Open the application' });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      `/submissions/${id(11)}`,
      `/submissions/${id(11)}`,
    ]);
    const decision = screen.getByRole('row', { name: /Decision released/ });
    expect(within(decision).getByText('Community Spaces Fund, Autumn 2026')).toBeTruthy();
    // The outcome is in the organisation's own word for it.
    expect(within(decision).getByText('Outcome: Funded')).toBeTruthy();
    const application = screen.getByRole('row', { name: /Application submitted/ });
    expect(within(application).getByText('Community Spaces Fund, Autumn 2026')).toBeTruthy();
    expect(within(application).queryByText(/Outcome/)).toBeNull();
  });

  it('records a call on the timeline for a member who may change records', async () => {
    const sent = stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
      [`POST /console/crm/parties/${id(1)}/interactions`]: (body) => ({
        status: 201,
        body: {
          id: id(12),
          ...(body as { kind: string; occurredAt: string; summary: string }),
          module: 'crm',
          source: null,
          recordedBy: id(13),
          loggedEmailId: null,
          about: null,
        },
      }),
    });
    open(
      `/crm/organisations/${id(1)}`,
      session({ permissions: ['crm.records.read', 'crm.records.manage'] }),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add a note, call or meeting' }));
    const form = screen.getByRole('form', { name: 'Record on the timeline' });

    await user.click(within(form).getByRole('button', { name: 'Save to the timeline' }));
    expect(within(form).getByText('Write what happened.')).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('POST'))).toHaveLength(0);

    await user.click(within(form).getByRole('radio', { name: /Call/ }));
    await user.type(within(form).getByLabelText(/What happened/), 'Asked about the spring round.');
    await user.click(within(form).getByRole('button', { name: 'Save to the timeline' }));

    expect(await screen.findByText('Call saved to the timeline.')).toBeTruthy();
    const posted = sent.find(({ key }) => key.startsWith('POST'))?.body as {
      kind: string;
      summary: string;
      occurredAt: string;
    };
    expect(posted.kind).toBe('call');
    expect(posted.summary).toBe('Asked about the spring round.');
    expect(posted.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/);
    const table = screen.getByRole('table', { name: 'Timeline of this record' });
    expect(within(table).getByText('Asked about the spring round.')).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Record on the timeline' })).toBeNull();
  });

  it('offers no way to record on the timeline to a member who only reads', async () => {
    stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
    });
    open(`/crm/organisations/${id(1)}`);
    await screen.findByRole('table', { name: 'Timeline of this record' });
    expect(screen.queryByRole('button', { name: 'Add a note, call or meeting' })).toBeNull();
  });

  it('shows value history to a member who can manage records', async () => {
    stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
      [`GET /console/organisations/${id(1)}/history`]: {
        status: 200,
        body: {
          entries: [
            {
              fieldId: 'organisation.name',
              previousValue: 'Riverside Club',
              newValue: 'Riverside Trust',
              changedAt: '2026-11-01T09:00:00.000Z',
              changedBy: id(5),
              changedByName: 'Priya Shah',
              byImport: true,
              clientId: null,
            },
            {
              fieldId: 'organisation.custom.region',
              fieldName: 'Region of work',
              previousValue: 'Town centre',
              newValue: 'Rural north',
              changedAt: '2026-10-01T09:00:00.000Z',
              changedBy: id(5),
              clientId: null,
            },
          ],
          nextCursor: null,
        },
      },
    });
    open(
      `/crm/organisations/${id(1)}`,
      session({ permissions: ['crm.records.read', 'party.records.manage'] }),
    );
    const history = await screen.findByRole('table', { name: 'Changes to details' });
    expect(within(history).getByText('Riverside Club')).toBeTruthy();
    expect(within(history).getByText('Name')).toBeTruthy();
    // One of the funder's own fields, by its own name (#1156).
    expect(within(history).getByText('Region of work')).toBeTruthy();
    expect(within(history).getByText('Town centre')).toBeTruthy();
    // Who, and whether an import did it (#1184).
    expect(within(history).getByText('Priya Shah, by an import')).toBeTruthy();
  });

  it('finds any other record to compare and merge, for a member who may merge (#1185)', async () => {
    const found = (n: number, label: string) => ({
      id: id(n),
      kind: 'organisation',
      label,
      status: 'active',
      verification: 'none',
    });
    const sent = stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
      'POST /console/crm/search': {
        status: 200,
        body: {
          results: [found(1, 'Riverside Trust'), found(2, 'The Boat Club')],
          nextCursor: null,
        },
      },
    });
    const user = userEvent.setup();
    open(
      `/crm/organisations/${id(1)}`,
      session({ permissions: ['crm.records.read', 'crm.parties.merge'] }),
    );
    await user.click(await screen.findByRole('button', { name: 'Merge with another record' }));
    const dialog = screen.getByRole('dialog', { name: 'Merge with another record' });
    await user.type(within(dialog).getByRole('searchbox', { name: /The other record/ }), 'Boat');
    await user.click(within(dialog).getByRole('button', { name: 'Find' }));
    const link = await within(dialog).findByRole('link', { name: 'Compare with The Boat Club' });
    expect(link.getAttribute('href')).toBe(`/crm/duplicates/organisation/${id(1)}/${id(2)}`);
    // Not with itself.
    expect(within(dialog).getAllByRole('link')).toHaveLength(1);
    expect(sent.find(({ key }) => key === 'POST /console/crm/search')?.body).toMatchObject({
      term: 'Boat',
      kinds: ['organisation'],
    });
  });

  it('follows a merged id to the survivor and says so', async () => {
    stubFetch({
      [`GET /console/crm/organisations/${id(9)}`]: {
        status: 200,
        body: { state: 'merged', survivorId: id(1) },
      },
      [`GET /console/crm/organisations/${id(1)}`]: { status: 200, body: record },
      [`GET /console/crm/parties/${id(1)}/timeline`]: { status: 200, body: timeline },
    });
    open(`/crm/organisations/${id(9)}`);
    expect(await screen.findByText('This record was merged')).toBeTruthy();
    expect(window.location.pathname).toBe(`/crm/organisations/${id(1)}`);
  });

  it('shows the not found page for a record the member may not see', async () => {
    stubFetch({
      [`GET /console/crm/organisations/${id(1)}`]: {
        status: 404,
        body: {
          type: 'about:blank',
          title: 'Problem',
          status: 404,
          detail: 'Not found.',
          requestId: 'r',
        },
      },
    });
    open(`/crm/organisations/${id(1)}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  });

  it('shows the not found page, and sends nothing, when crm is off', async () => {
    const sent = stubFetch({});
    open(`/crm/organisations/${id(1)}`, session({ modules: [] }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
    expect(sent).toEqual([]);
  });
});

describe('person', () => {
  it('shows an erased person by their status only, with no timeline request', async () => {
    const sent = stubFetch({
      [`GET /console/crm/people/${id(2)}`]: { status: 200, body: { state: 'erased' } },
    });
    open(`/crm/people/${id(2)}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Erased person' })).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it('lists the organisations the person is a contact for', async () => {
    stubFetch({
      [`GET /console/crm/people/${id(2)}`]: {
        status: 200,
        body: {
          state: 'current',
          status: 'active',
          person: {
            id: id(2),
            givenName: 'Sam',
            familyName: 'Patel',
            email: 'sam@example.org',
            phone: null,
            organisations: [{ id: id(1), name: 'Riverside Trust' }],
            updatedAt: '2026-10-01T09:00:00.000Z',
            consents: [],
          },
          lists: [],
          externalReferences: [],
          timeline: { interactions: 0, latestAt: null },
        },
      },
      [`GET /console/crm/parties/${id(2)}/timeline`]: {
        status: 200,
        body: { interactions: [], nextCursor: null },
      },
    });
    open(`/crm/people/${id(2)}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Sam Patel' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Riverside Trust' }).getAttribute('href')).toBe(
      `/crm/organisations/${id(1)}`,
    );
    expect(await screen.findByText(/Nothing has happened with this record yet/)).toBeTruthy();
  });
});

describe('adding a record by hand', () => {
  const managing = () => session({ permissions: ['crm.records.read', 'crm.records.manage'] });

  it('offers the two ways to add a record only to a member who may change records', async () => {
    stubFetch({});
    const { unmount } = open('/crm', managing());
    const link = await screen.findByRole('link', { name: 'Add an organisation' });
    expect(link.getAttribute('href')).toBe('/crm/add-organisation');
    expect(screen.getByRole('link', { name: 'Add a person' })).toBeTruthy();
    unmount();

    open('/crm');
    await screen.findByRole('heading', { name: 'Organisations and people' });
    expect(screen.queryByRole('link', { name: 'Add an organisation' })).toBeNull();
  });

  it('shows the people like a new one first, then adds them anyway and opens the record', async () => {
    const sent = stubFetch({
      'POST /console/crm/new-records/similar': {
        status: 200,
        body: {
          similar: [{ id: id(3), kind: 'person', label: 'Ada Lovelace', signals: ['email'] }],
        },
      },
      'POST /console/crm/new-records': { status: 201, body: { id: id(4), kind: 'person' } },
      [`GET /console/crm/people/${id(4)}`]: { status: 404 },
    });
    open('/crm/add-person', managing());
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('First name'), 'Ada');
    await user.type(screen.getByLabelText('Last name'), 'King');
    await user.type(screen.getByLabelText(/^Email address/), 'ada@example.org');
    await user.click(screen.getByRole('button', { name: 'Add the person' }));

    const similar = await screen.findByRole('region', { name: 'One record looks like this one' });
    expect(within(similar).getByRole('link', { name: 'Ada Lovelace' }).getAttribute('href')).toBe(
      `/crm/people/${id(3)}`,
    );
    expect(within(similar).getByText('Same email address')).toBeTruthy();
    expect(sent.filter(({ key }) => key === 'POST /console/crm/new-records')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Add the person anyway' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/crm/people/${id(4)}`);
    });
    const added = sent.find(({ key }) => key === 'POST /console/crm/new-records');
    expect(added?.body).toEqual({
      kind: 'person',
      input: { givenName: 'Ada', familyName: 'King', email: 'ada@example.org' },
    });
  });

  it('asks for the person’s name, not "your" name, when the member adds someone with none', async () => {
    const sent = stubFetch({});
    open('/crm/add-person', managing());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add the person' }));

    // The portal's words for the same problem are "Enter your first name."
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText("Enter the person's first name.")).toBeTruthy();
    expect(within(summary).getByText("Enter the person's last name.")).toBeTruthy();
    expect(screen.queryByText(/Enter your/)).toBeNull();
    expect(screen.getByLabelText('First name').getAttribute('aria-invalid')).toBe('true');
    expect(sent.filter(({ key }) => key.startsWith('POST '))).toHaveLength(0);
  });

  it('puts a missing detail on its field before asking, then adds an organisation like no other', async () => {
    const sent = stubFetch({
      'POST /console/crm/new-records/similar': { status: 200, body: { similar: [] } },
      'POST /console/crm/new-records': { status: 201, body: { id: id(5), kind: 'organisation' } },
      [`GET /console/crm/organisations/${id(5)}`]: { status: 404 },
    });
    open('/crm/add-organisation', managing());
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add the organisation' }));
    expect(await screen.findAllByText('Enter the name of the organisation.')).not.toHaveLength(0);
    expect(sent).toHaveLength(0);

    await user.type(screen.getByLabelText('Name'), 'Mill Lane Trust');
    await user.type(screen.getByLabelText('Address line 1'), '1 Mill Lane');
    await user.type(screen.getByLabelText('Town or city'), 'Northfield');
    await user.type(screen.getByLabelText('Postcode'), 'NF1 3QR');
    await user.click(screen.getByRole('button', { name: 'Add the organisation' }));
    await waitFor(() => {
      expect(window.location.pathname).toBe(`/crm/organisations/${id(5)}`);
    });
    expect(sent.filter(({ key }) => key === 'POST /console/crm/new-records/similar')).toHaveLength(
      1,
    );
    const added = sent.find(({ key }) => key === 'POST /console/crm/new-records')?.body as {
      input: { name: string; identifiers: unknown[]; registeredAddress: { countryCode: string } };
    };
    expect(added.input.name).toBe('Mill Lane Trust');
    expect(added.input.identifiers).toEqual([]);
    expect(added.input.registeredAddress.countryCode).toBe('GB');
  });
});

describe('times on the timeline form', () => {
  it("reads a local time in the funder's zone, in summer and winter", () => {
    expect(instantIn('2026-07-01T09:30', 'Europe/London')).toBe('2026-07-01T08:30:00.000Z');
    expect(instantIn('2026-12-07T09:30', 'Europe/London')).toBe('2026-12-07T09:30:00.000Z');
    expect(instantIn('2026-12-07', 'Europe/London')).toBeNull();
    expect(localNow('Europe/London', new Date('2026-07-01T08:30:00Z'))).toBe('2026-07-01T09:30');
  });
});
