// SPDX-License-Identifier: AGPL-3.0-or-later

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
        body: { id: id(50), scheme: 'GB-CHC', identifier: '1000003', verification: null },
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
          { id: id(60), scheme: 'GB-CHC', identifier: '1234567', verified: true },
          { id: id(61), scheme: 'GB-COH', identifier: '01234567', verified: false },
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
      },
    };
    await user.click(within(dialog).getByRole('button', { name: 'Yes, I checked it' }));
    expect(await screen.findByText('Identifier verified.')).toBeTruthy();
  });
});

describe('changing a person', () => {
  it('sends the name and phone number, never the email address', async () => {
    const sent = stubFetch({
      [`GET /console/crm/people/${PERSON}`]: { status: 200, body: personRecord },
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
});
