// SPDX-License-Identifier: AGPL-3.0-or-later

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { partyMessages } from '@pixel-scientists/party/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetNames } from './labels.tsx';
import { id, open, organisationRecord, problem, session, stubFetch } from './harness.test.tsx';

const ORG = id(1);
const PERSON = id(2);
const manager = session(['party.records.manage']);
const reader = session([]);

const history = { entries: [], nextCursor: null };
const timeline = { items: [], nextCursor: null };

const organisationApi = (name = 'Riverside Trust') => ({
  [`GET /console/crm/organisations/${ORG}`]: { status: 200, body: organisationRecord(name) },
  [`GET /console/crm/parties/${ORG}/timeline`]: { status: 200, body: timeline },
  [`GET /console/organisations/${ORG}/history`]: { status: 200, body: history },
});

/** What a change answers: the organisation as it now is. */
const managed = (name: string) => {
  const { organisation } = organisationRecord(name);
  return {
    id: organisation.id,
    name,
    legalForm: organisation.legalForm,
    registeredAddress: organisation.registeredAddress,
    website: null,
    identifiers: [],
    relationships: [],
  };
};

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

beforeEach(() => {
  forgetNames();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('changing an organisation', () => {
  it('offers no change to a member who may only read records', async () => {
    stubFetch(organisationApi());
    open(`/crm/organisations/${ORG}`, reader);
    expect(await screen.findByRole('heading', { level: 1, name: 'Riverside Trust' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change details' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add identifier' })).toBeNull();
  });

  it('sends the changed details, says they are saved and reads the record again', async () => {
    let reads = 0;
    const sent = stubFetch({
      ...organisationApi(),
      [`GET /console/crm/organisations/${ORG}`]: () => {
        reads += 1;
        return {
          status: 200,
          body: organisationRecord(reads === 1 ? 'Riverside Trust' : 'Riverside Arts Trust'),
        };
      },
      [`PUT /console/organisations/${ORG}`]: { status: 200, body: managed('Riverside Arts Trust') },
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Change details' }));
    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Riverside Arts Trust');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Details saved.')).toBeTruthy();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Riverside Arts Trust' }),
    ).toBeTruthy();
    const put = sent.find(({ key }) => key === `PUT /console/organisations/${ORG}`);
    expect(put?.body).toEqual({
      name: 'Riverside Arts Trust',
      legalForm: 'registered_charity',
      registeredAddress: {
        line1: '1 Mill Lane',
        town: 'Northfield',
        postcode: 'NF1 3QR',
        countryCode: 'GB',
      },
    });
  });

  it('shows the problem the API gives for a field', async () => {
    stubFetch({
      ...organisationApi(),
      [`PUT /console/organisations/${ORG}`]: {
        ...problem(400, 'Some fields are not valid. Fix the fields listed and try again.'),
        body: {
          ...problem(400, 'Some fields are not valid. Fix the fields listed and try again.').body,
          errors: [{ field: 'body.registeredAddress.postcode', message: 'Enter a real postcode.' }],
        },
      },
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Change details' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText('Enter a real postcode.')).toBeTruthy();
  });

  it('adds an identifier on a register the organisation has none on', async () => {
    const sent = stubFetch({
      ...organisationApi(),
      [`POST /console/organisations/${ORG}/identifiers`]: {
        status: 201,
        body: {
          id: id(50),
          scheme: 'GB-CHC',
          identifier: '1000003',
          verification: null,
          updatedAt: '2026-12-06T10:00:00.000Z',
        },
      },
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Add identifier' }));
    await user.type(screen.getByLabelText('Number'), '1000003');
    await user.click(screen.getByRole('button', { name: 'Add identifier' }));

    expect(await screen.findByText('Identifier added.')).toBeTruthy();
    const post = sent.find(({ key }) => key.endsWith('/identifiers'));
    expect(post?.body).toEqual({ scheme: 'GB-CHC', identifier: '1000003' });
    expect(post?.headers['Idempotency-Key'] ?? post?.headers['idempotency-key']).toBeTruthy();
  });
});

describe("an organisation's identifiers", () => {
  const withIdentifiers = () => {
    const record = organisationRecord('Riverside Trust');
    return {
      ...record,
      organisation: {
        ...record.organisation,
        identifiers: [
          {
            id: id(60),
            scheme: 'GB-CHC',
            identifier: '1234567',
            verified: true,
            updatedAt: '2026-10-01T09:00:00.000Z',
          },
          {
            id: id(61),
            scheme: 'GB-COH',
            identifier: '01234567',
            verified: false,
            updatedAt: '2026-10-01T09:00:00.000Z',
          },
        ],
      },
    };
  };
  const api = {
    ...organisationApi(),
    [`GET /console/crm/organisations/${ORG}`]: { status: 200, body: withIdentifiers() },
  };

  it('offers nothing on a verified number, and nothing to a member who only reads', async () => {
    stubFetch(api);
    open(`/crm/organisations/${ORG}`, manager);
    expect(await screen.findByRole('button', { name: 'Remove 01234567' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove 1234567' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Verify 1234567' })).toBeNull();
  });

  it('shows a reader no actions', async () => {
    stubFetch(api);
    open(`/crm/organisations/${ORG}`, reader);
    expect(
      await screen.findByRole('table', { name: 'Identifiers of this organisation' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove 01234567' })).toBeNull();
  });

  it('removes an unverified number after asking', async () => {
    const sent = stubFetch({
      ...api,
      [`DELETE /console/organisations/${ORG}/identifiers/${id(61)}`]: { status: 204 },
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Remove 01234567' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove this number' });
    expect(within(dialog).getByText(/stays in its history/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Remove it' }));

    expect(await screen.findByText('Identifier removed.')).toBeTruthy();
    expect(sent.map(({ key }) => key)).toContain(
      `DELETE /console/organisations/${ORG}/identifiers/${id(61)}`,
    );
  });

  it('verifies an unverified number after asking, and shows a refusal in the dialog', async () => {
    let answer: { status: number; body?: unknown } = problem(
      409,
      'This number is already verified on another organisation. Check the possible duplicates and merge them.',
    );
    stubFetch({
      ...api,
      [`PUT /console/organisations/${ORG}/identifiers/${id(61)}/verification`]: () => answer,
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Verify 01234567' }));
    const dialog = screen.getByRole('dialog', { name: 'Verify this number' });
    await user.click(within(dialog).getByRole('button', { name: 'Yes, I checked it' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'already verified on another organisation',
    );

    answer = {
      status: 200,
      body: {
        id: id(61),
        scheme: 'GB-COH',
        identifier: '01234567',
        verification: {
          verifiedAt: '2026-12-06T10:00:00.000Z',
          verifiedBy: id(900),
          verifiedByName: null,
        },
        updatedAt: '2026-12-06T10:00:00.000Z',
      },
    };
    await user.click(within(dialog).getByRole('button', { name: 'Yes, I checked it' }));
    expect(await screen.findByText('Identifier verified.')).toBeTruthy();
  });

  it('verifies nothing when the number has changed, and shows the new one to check', async () => {
    let number = '01234567';
    const sent = stubFetch({
      ...api,
      [`GET /console/crm/organisations/${ORG}`]: () => {
        const record = withIdentifiers();
        const identifiers = record.organisation.identifiers.map((one) =>
          one.verified ? one : { ...one, identifier: number },
        );
        return {
          status: 200,
          body: { ...record, organisation: { ...record.organisation, identifiers } },
        };
      },
      [`PUT /console/organisations/${ORG}/identifiers/${id(61)}/verification`]: () => {
        number = '07654321';
        return {
          status: staleProblem.status,
          body: { ...staleProblem, requestId: 'req_test' },
        };
      },
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Verify 01234567' }));
    const dialog = screen.getByRole('dialog', { name: 'Verify this number' });
    await user.click(within(dialog).getByRole('button', { name: 'Yes, I checked it' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('is not verified');
    expect(within(dialog).queryByRole('button', { name: 'Yes, I checked it' })).toBeNull();
    const put = sent.find(({ key }) => key.startsWith('PUT'));
    expect(new Headers(put?.headers).get(openedAtHeader)).toBe('2026-10-01T09:00:00.000Z');

    await user.click(within(dialog).getByRole('button', { name: 'Show the new number' }));
    expect(await screen.findByRole('button', { name: 'Verify 07654321' })).toBeTruthy();
  });
});

describe('changing a person', () => {
  it('sends the name and phone number, never the email address', async () => {
    const sent = stubFetch({
      [`GET /console/crm/people/${PERSON}`]: {
        status: 200,
        body: { ...personRecord, person: { ...personRecord.person, hasAccount: true } },
      },
      [`GET /console/crm/parties/${PERSON}/timeline`]: { status: 200, body: timeline },
      [`GET /console/people/${PERSON}/history`]: { status: 200, body: history },
      [`PUT /console/people/${PERSON}`]: {
        status: 200,
        body: {
          id: PERSON,
          givenName: 'Sam',
          familyName: 'Patel',
          email: 'sam@example.org',
          phone: '01632 960001',
          relationships: [],
        },
      },
    });
    const user = userEvent.setup();
    open(`/crm/people/${PERSON}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Change details' }));
    expect(screen.queryByLabelText(/^Email address/)).toBeNull();
    await user.type(screen.getByLabelText(/Phone number/), '01632 960001');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Details saved.')).toBeTruthy();
    await waitFor(() => {
      expect(sent.find(({ key }) => key === `PUT /console/people/${PERSON}`)?.body).toEqual({
        givenName: 'Sam',
        familyName: 'Patel',
        phone: '01632 960001',
      });
    });
  });

  it('corrects the address of somebody with no account (#1182)', async () => {
    const without = {
      ...personRecord,
      person: { ...personRecord.person, email: 'smaptel@example.org', hasAccount: false },
    };
    const sent = stubFetch({
      [`GET /console/crm/people/${PERSON}`]: { status: 200, body: without },
      [`GET /console/crm/parties/${PERSON}/timeline`]: { status: 200, body: timeline },
      [`GET /console/people/${PERSON}/history`]: { status: 200, body: history },
      [`PUT /console/people/${PERSON}`]: {
        status: 200,
        body: {
          id: PERSON,
          givenName: 'Sam',
          familyName: 'Patel',
          email: 'sam@example.org',
          phone: null,
          relationships: [],
        },
      },
    });
    const user = userEvent.setup();
    open(`/crm/people/${PERSON}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Change details' }));
    const email = screen.getByLabelText(/^Email address/);
    expect((email as HTMLInputElement).value).toBe('smaptel@example.org');
    await user.clear(email);
    await user.type(email, 'sam@example.org');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Details saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT /console/people/${PERSON}`)?.body).toEqual({
      givenName: 'Sam',
      familyName: 'Patel',
      email: 'sam@example.org',
    });
  });

  it('records that they rang and asked you to stop', async () => {
    const STOPS = `/console/people/${PERSON}/contact-stops`;
    const agreed = {
      purposes: [{ key: 'future_funding', label: 'Future funding', archived: false }],
      choices: [
        {
          purpose: 'future_funding',
          purposeLabel: 'Future funding',
          channel: 'email',
          allowed: true,
          recordedAt: '2026-10-01T09:00:00.000Z',
        },
      ],
      stops: [],
    };
    const stopped = {
      ...agreed,
      choices: agreed.choices.map((choice) => ({ ...choice, allowed: false })),
      stops: [
        {
          id: id(70),
          channel: 'email',
          purposeLabel: null,
          reason: 'staff_entry',
          recordedAt: '2026-12-06T10:00:00.000Z',
        },
      ],
    };
    let now: unknown = agreed;
    const sent = stubFetch({
      [`GET /console/crm/people/${PERSON}`]: { status: 200, body: personRecord },
      [`GET /console/crm/parties/${PERSON}/timeline`]: { status: 200, body: timeline },
      [`GET /console/people/${PERSON}/history`]: { status: 200, body: history },
      [`GET ${STOPS}`]: () => ({ status: 200, body: now }),
      [`POST ${STOPS}`]: () => {
        now = stopped;
        return { status: 201, body: stopped };
      },
    });
    const user = userEvent.setup();
    open(`/crm/people/${PERSON}`, {
      ...manager,
      permissions: [...manager.permissions, 'party.records.read'],
    });

    expect(await screen.findByText('Allowed')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Record that they asked you to stop' }));
    await user.click(screen.getByRole('button', { name: 'Stop marketing to them' }));

    expect(await screen.findByText('Recorded. Marketing to them has stopped.')).toBeTruthy();
    expect(await screen.findByText('Not allowed')).toBeTruthy();
    expect(screen.getByText(/All marketing, by email, on 6 December 2026/)).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${STOPS}`)?.body).toEqual({
      reason: 'staff_entry',
      purpose: null,
      channels: ['email', 'sms', 'phone', 'post'],
    });
  });

  it('adds an email address where there is none, once', async () => {
    const without = {
      ...personRecord,
      person: { ...personRecord.person, email: null, phone: null },
    };
    const sent = stubFetch({
      [`GET /console/crm/people/${PERSON}`]: { status: 200, body: without },
      [`GET /console/crm/parties/${PERSON}/timeline`]: { status: 200, body: timeline },
      [`GET /console/people/${PERSON}/history`]: { status: 200, body: history },
      [`PUT /console/people/${PERSON}`]: problem(409, partyMessages.emailHeld),
    });
    const user = userEvent.setup();
    open(`/crm/people/${PERSON}`, manager);

    expect(await screen.findByText('None on record')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Change details' }));
    await user.type(screen.getByLabelText(/^Email address/), 'sam@example.org');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(sent.find(({ key }) => key === `PUT /console/people/${PERSON}`)?.body).toEqual({
      givenName: 'Sam',
      familyName: 'Patel',
      email: 'sam@example.org',
    });
    // Somebody else added one first.
    expect(await screen.findByText(partyMessages.emailHeld)).toBeTruthy();
  });
});

describe("an organisation's contacts", () => {
  const CONTACT = id(40);
  const LINK = id(41);
  const withContact = () => {
    const record = organisationRecord('Riverside Trust');
    return {
      ...record,
      organisation: {
        ...record.organisation,
        updatedAt: '2026-10-01T09:00:00.000Z',
        contacts: [
          {
            personId: CONTACT,
            givenName: 'Ada',
            familyName: 'Lovelace',
            email: 'ada@example.org',
            relationshipId: LINK,
            startsOn: '2026-01-05',
          },
        ],
      },
    };
  };
  const api = {
    ...organisationApi(),
    [`GET /console/crm/organisations/${ORG}`]: { status: 200, body: withContact() },
  };
  const link = (endsOn: string | null, person = CONTACT, name = 'Ada Lovelace') => ({
    id: LINK,
    type: 'contact_for',
    from: { id: person, kind: 'person', name },
    to: { id: ORG, kind: 'organisation', name: 'Riverside Trust' },
    startsOn: '2026-01-05',
    endsOn,
  });

  it('shows a reader the contacts and nothing to change them', async () => {
    stubFetch(api);
    open(`/crm/organisations/${ORG}`, reader);
    expect(await screen.findByRole('link', { name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a contact' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove access/ })).toBeNull();
  });

  it('finds a person and makes them a contact, leaving out anyone who already is', async () => {
    const sent = stubFetch({
      ...api,
      'POST /console/crm/search': {
        status: 200,
        body: {
          results: [
            {
              id: CONTACT,
              kind: 'person',
              label: 'Ada Lovelace',
              status: 'active',
              verification: 'none',
            },
            {
              id: PERSON,
              kind: 'person',
              label: 'Sam Patel',
              status: 'active',
              verification: 'none',
            },
            { id: id(42), kind: 'person', label: 'Gone', status: 'erased', verification: 'none' },
          ],
          nextCursor: null,
        },
      },
      [`POST /console/organisations/${ORG}/relationships`]: {
        status: 201,
        body: link(null, PERSON, 'Sam Patel'),
      },
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Add a contact' }));
    await user.type(screen.getByRole('searchbox', { name: /Person/ }), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Find' }));
    const choose = await screen.findByRole('combobox', { name: 'Choose the person' });
    expect(within(choose).queryByRole('option', { name: 'Ada Lovelace' })).toBeNull();
    expect(within(choose).queryByRole('option', { name: 'Gone' })).toBeNull();
    await user.selectOptions(choose, 'Sam Patel');
    await user.click(screen.getByRole('button', { name: 'Add contact' }));

    expect(
      await screen.findByText('Sam Patel can now act for this organisation in the portal.'),
    ).toBeTruthy();
    const added = sent.find(
      ({ key }) => key === `POST /console/organisations/${ORG}/relationships`,
    );
    expect(added?.body).toEqual({ type: 'contact_for', personId: PERSON });
    expect(added?.headers['Idempotency-Key'] ?? added?.headers['idempotency-key']).toBeTruthy();
    expect(sent.some(({ key }) => key === 'POST /console/crm/search')).toBe(true);
  });

  it("asks before taking a contact's access away, then ends the link", async () => {
    const sent = stubFetch({
      ...api,
      [`PATCH /console/relationships/${LINK}`]: { status: 200, body: link('2026-12-20') },
    });
    const user = userEvent.setup();
    open(`/crm/organisations/${ORG}`, manager);

    await user.click(await screen.findByRole('button', { name: 'Remove access for Ada Lovelace' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove portal access' });
    expect(within(dialog).getByText(/straight away/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Remove access' }));

    expect(
      await screen.findByText(
        'Ada Lovelace can no longer act for this organisation in the portal.',
      ),
    ).toBeTruthy();
    const ended = sent.find(({ key }) => key === `PATCH /console/relationships/${LINK}`);
    expect(JSON.stringify(ended?.body)).toMatch(/^\{"endsOn":"\d{4}-\d{2}-\d{2}"\}$/);
  });
});
