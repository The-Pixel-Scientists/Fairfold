// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Organisation Profile screens at work: what each sends, and what each
// refuses to do. How they look is checked by e2e/passport-accessibility.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '/northfield/organisation-profile';
const PROFILE = '/console/organisation-profile';
const stamp = '2026-11-03T09:00:00.000Z';

const SHARE = uuid(1);
const POLICY = uuid(2);
const REQUEST = uuid(3);
const RECEIVED = uuid(4);
const ORGANISATION = uuid(5);
const PERSON = uuid(6);
const ENTRY = uuid(7);
const TEMPLATE = uuid(8);
const KIND = uuid(9);

const session = (roles: readonly string[] = ['tenant_admin']) => ({
  'GET /auth/session': ok(
    consoleSession({ modules: ['grants', 'passport'], roles: [...roles] as never }),
  ),
});

const details = {
  id: uuid(20),
  name: 'Harbour Lane Community Kitchen',
  otherName: null,
  legalForm: null,
  charityNumber: null,
  companyNumber: null,
  foundedOn: null,
  purpose: null,
  activities: null,
  beneficiaries: null,
  worksIn: null,
  email: null,
  phone: null,
  website: null,
  addressLine1: null,
  addressLine2: null,
  town: null,
  postcode: null,
  country: 'GB',
  confirmedAt: null,
  updatedAt: stamp,
};

const policy = {
  id: POLICY,
  kindId: KIND,
  kindName: 'Safeguarding policy',
  title: 'Keeping people safe',
  archived: false,
  versionId: uuid(21),
  number: 1,
  approvedOn: null,
  expiresOn: null,
  state: 'current',
};

const profile = {
  details,
  extraDetails: [],
  people: [],
  documents: [policy],
  years: [],
  bankAccounts: [],
  todo: [],
  currency: 'GBP',
  ready: { done: 1, of: 9 },
};

const nothing = { ...profile, details: null, documents: [] };

const asked = { code: 'safeguarding_policy', name: 'Safeguarding policy', needed: true };

const share = {
  id: SHARE,
  connectionId: uuid(22),
  funder: 'Eastmere Trust',
  purpose: 'Community Fund 2027',
  status: 'waiting',
  closesOn: '2026-12-31',
  openedAt: stamp,
  decidedAt: null,
  reading: 'synthetic-reading',
  asked: ['details', 'people'],
  sections: ['details'],
  documents: [
    {
      position: 0,
      asked,
      documentId: null,
      versionId: null,
      title: null,
      number: null,
      approvedOn: null,
      expiresOn: null,
      notHeld: false,
      delivered: false,
    },
  ],
  content: {
    name: 'Harbour Lane Community Kitchen',
    details: {
      otherName: null,
      legalForm: null,
      charityNumber: null,
      companyNumber: null,
      foundedOn: null,
      purpose: null,
      activities: null,
      beneficiaries: null,
      worksIn: null,
    },
    contact: null,
    figures: null,
    bank: null,
    extraDetails: null,
  },
  people: [],
  decidedBy: null,
  reason: null,
  updatedAt: stamp,
};

const request = {
  id: REQUEST,
  organisationId: ORGANISATION,
  organisationName: 'Millbrook Youth Theatre',
  applicationId: null,
  purpose: 'Small grants 2027',
  status: 'open',
  closesOn: '2026-12-31',
  madeAt: stamp,
  receivedId: null,
  mayBeOther: false,
  sections: ['details'],
  documents: [asked],
  opened: false,
  askedAgain: false,
  answeredAt: null,
  otherOrganisation: null,
};

const received = {
  id: RECEIVED,
  requestId: REQUEST,
  organisationId: ORGANISATION,
  organisationName: 'Millbrook Youth Theatre',
  applicationId: null,
  purpose: 'Small grants 2026',
  receivedAt: stamp,
  asked: ['details', 'people', 'bank'],
  sections: ['details', 'people'],
  content: { ...share.content, name: 'Millbrook Youth Theatre' },
  people: [
    {
      id: ENTRY,
      name: 'Mary Somerville',
      role: 'Chair',
      isTrustee: true,
      isMainContact: false,
      isSignatory: false,
      startedOn: null,
      personId: null,
      updatedAt: stamp,
    },
  ],
  documents: [],
  newerId: null,
  earlier: null,
  otherOrganisation: null,
};

const other = {
  asked: { name: 'Millbrook Youth Theatre', numbers: ['1123456', '01234567'] },
  sent: { name: 'Quillfeather Trust', numbers: [] },
};

const found = (kind: string, id: string, label: string) => ({
  audience: 'staff',
  groups: [{ module: 'party', results: [{ kind, id, label }], more: false }],
});

const bodyOf = (sent: ReturnType<typeof stubApi>, key: string) =>
  sent.find((request) => request.key === key)?.body;

describe('starting a profile', () => {
  it('asks for a name and nothing else, then shows what to do next', async () => {
    const user = userEvent.setup();
    let started = false;
    const sent = stubApi({
      ...session(),
      [`GET ${PROFILE}`]: () => ok(started ? profile : nothing),
      [`POST ${PROFILE}`]: () => {
        started = true;
        return { status: 201, body: details };
      },
      'GET /console/profile-requests': ok({ requests: [], nextCursor: null, counts: [] }),
    });
    openConsole(AT);

    await user.type(
      await screen.findByLabelText(/name/i, { selector: 'input' }),
      'Harbour Lane Community Kitchen',
    );
    await user.click(screen.getByRole('button', { name: /Start/ }));

    expect(await screen.findByText('Profile started. Work down the list below.')).toBeTruthy();
    expect(bodyOf(sent, `POST ${PROFILE}`)).toEqual({ name: 'Harbour Lane Community Kitchen' });
  });
});

describe('the profile', () => {
  it('adds somebody new with their role', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${PROFILE}`]: ok(profile),
      [`POST ${PROFILE}/people`]: {
        status: 201,
        body: {
          id: ENTRY,
          personId: PERSON,
          name: 'Mary Somerville',
          role: 'Chair',
          isTrustee: true,
          isMainContact: false,
          isSignatory: false,
          startedOn: null,
          endedOn: null,
          updatedAt: stamp,
        },
      },
    });
    openConsole(`${AT}/profile`);

    await user.click(await screen.findByRole('button', { name: 'Add a person' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a person' });
    await user.click(within(dialog).getByRole('radio', { name: 'No, add them' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save person' }));
    expect(await within(dialog).findAllByText('Enter their first name.')).not.toHaveLength(0);

    await user.type(within(dialog).getByLabelText('First name'), 'Mary');
    await user.type(within(dialog).getByLabelText('Last name'), 'Somerville');
    await user.type(within(dialog).getByLabelText('Email'), 'mary@example.org');
    await user.type(within(dialog).getByLabelText('Role'), 'Chair');
    await user.click(within(dialog).getByRole('checkbox', { name: /trustee/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save person' }));

    expect(await screen.findByText('Person added.')).toBeTruthy();
    expect(bodyOf(sent, `POST ${PROFILE}/people`)).toEqual({
      personId: null,
      newPerson: { givenName: 'Mary', familyName: 'Somerville', email: 'mary@example.org' },
      role: 'Chair',
      isTrustee: true,
      isMainContact: false,
      isSignatory: false,
      startedOn: null,
      endedOn: null,
    });
  });

  it('refuses a year with no amounts beside each box, and sends pence', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${PROFILE}`]: ok(profile),
      [`POST ${PROFILE}/years`]: {
        status: 201,
        body: {
          id: uuid(30),
          endedOn: '2026-03-31',
          currency: 'GBP',
          incomeMinor: 1_250_050,
          spendingMinor: 0,
          reservesMinor: null,
          employees: null,
          volunteers: 12,
          accountsChecked: 'examined',
          documentId: null,
          updatedAt: stamp,
        },
      },
    });
    openConsole(`${AT}/profile`);

    await user.click(await screen.findByRole('button', { name: 'Add a year' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a financial year' });
    await user.click(within(dialog).getByRole('button', { name: 'Save year' }));
    expect(await within(dialog).findAllByText('Enter an amount of 0 or more.')).not.toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/Last day of the year/), {
      target: { value: '2026-03-31' },
    });
    await user.type(within(dialog).getByLabelText(/Total income/), '12500.50');
    await user.type(within(dialog).getByLabelText(/Total spending/), '0');
    await user.type(within(dialog).getByLabelText(/Free reserves/), '-£1,200');
    await user.type(within(dialog).getByLabelText(/Volunteers/), '12');
    await user.click(within(dialog).getByRole('radio', { name: 'Independently examined' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save year' }));

    expect(await screen.findByText('Year added.')).toBeTruthy();
    expect(bodyOf(sent, `POST ${PROFILE}/years`)).toEqual({
      endedOn: '2026-03-31',
      incomeMinor: 1_250_050,
      spendingMinor: 0,
      reservesMinor: -120_000,
      employees: null,
      volunteers: 12,
      accountsChecked: 'examined',
      documentId: null,
    });
  });

  it('is not shown to a member who only reads what others share', async () => {
    stubApi(session(['due_diligence_officer']));
    openConsole(`${AT}/profile`);
    expect(await screen.findByText("You cannot see your organisation's profile")).toBeTruthy();
  });
});

describe('a share', () => {
  const reads = {
    [`GET /console/profile-shares/${SHARE}`]: ok(share),
    [`GET ${PROFILE}`]: ok(profile),
  };

  it('opens with a code, however it was typed', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...reads,
      'GET /console/profile-shares': ok({ shares: [], nextCursor: null }),
      'POST /console/profile-shares/open': { status: 201, body: share },
    });
    openConsole(`${AT}/shares`);

    await user.type(await screen.findByLabelText('Code'), 'o1234 56789-abcde fghjk');
    await user.click(screen.getByRole('button', { name: 'Open the request' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Share with Eastmere Trust' }),
    ).toBeTruthy();
    expect(bodyOf(sent, 'POST /console/profile-shares/open')).toEqual({
      code: '0123456789ABCDEFGHJK',
    });
  });

  it('cannot be approved while there are choices nobody has checked', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...reads,
      [`PUT /console/profile-shares/${SHARE}`]: ok(share),
    });
    openConsole(`${AT}/shares/${SHARE}`);

    await user.click(await screen.findByRole('checkbox', { name: 'Trustees and people' }));
    await user.click(screen.getByRole('button', { name: 'Approve and share' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/Save your choices first/)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Safeguarding policy'), 'Keeping people safe');
    await user.click(screen.getByRole('button', { name: 'Save choices' }));
    expect(await screen.findByText(/Choices saved/)).toBeTruthy();
    expect(bodyOf(sent, `PUT /console/profile-shares/${SHARE}`)).toEqual({
      sections: ['details', 'people'],
      documents: [{ position: 0, documentId: POLICY, notHeld: false }],
    });
  });

  it('says why the approval was refused, and stays open', async () => {
    const user = userEvent.setup();
    const refusal =
      'Choose a document for each one the funder needs, or answer that you do not have it.';
    stubApi({
      ...session(),
      ...reads,
      [`POST /console/profile-shares/${SHARE}/approve`]: problem(409, refusal),
    });
    openConsole(`${AT}/shares/${SHARE}`);

    await user.click(await screen.findByRole('button', { name: 'Approve and share' }));
    const dialog = await screen.findByRole('dialog', { name: 'Share this with Eastmere Trust?' });
    await user.click(within(dialog).getByRole('button', { name: 'Approve and share' }));
    expect(await within(dialog).findByText(refusal)).toBeTruthy();
  });

  it('asks who it is again when the sign-in is not recent, then goes', async () => {
    const user = userEvent.setup();
    let fresh = false;
    const sent = stubApi({
      ...session(),
      ...reads,
      [`POST /console/profile-shares/${SHARE}/approve`]: () =>
        fresh
          ? ok({ ...share, status: 'approved', decidedAt: stamp })
          : problem(403, 'Confirm it is you again, then try again.'),
      'POST /auth/step-up': () => {
        fresh = true;
        return ok(consoleSession({ modules: ['grants', 'passport'], roles: ['tenant_admin'] }));
      },
    });
    openConsole(`${AT}/shares/${SHARE}`);

    await user.click(await screen.findByRole('button', { name: 'Approve and share' }));
    const confirm = await screen.findByRole('dialog', { name: 'Share this with Eastmere Trust?' });
    await user.click(within(confirm).getByRole('button', { name: 'Approve and share' }));

    const again = await screen.findByLabelText(/Password/);
    await user.type(again, 'a synthetic password');
    await user.type(screen.getByLabelText(/code/i), '123456');
    await user.click(screen.getByRole('button', { name: /Confirm|Continue/ }));

    expect(await screen.findByText('Shared with Eastmere Trust.')).toBeTruthy();
    expect(sent.filter(({ key }) => key.endsWith('/approve'))).toHaveLength(2);
    expect(bodyOf(sent, `POST /console/profile-shares/${SHARE}/approve`)).toEqual({
      reading: 'synthetic-reading',
    });
  });

  it('says why it was refused after they confirmed who they are', async () => {
    const user = userEvent.setup();
    const refusal = 'Someone else has decided this already.';
    let fresh = false;
    stubApi({
      ...session(),
      ...reads,
      [`POST /console/profile-shares/${SHARE}/approve`]: () =>
        fresh ? problem(409, refusal) : problem(403, 'Confirm it is you again, then try again.'),
      'POST /auth/step-up': () => {
        fresh = true;
        return ok(consoleSession({ modules: ['grants', 'passport'], roles: ['tenant_admin'] }));
      },
    });
    openConsole(`${AT}/shares/${SHARE}`);

    await user.click(await screen.findByRole('button', { name: 'Approve and share' }));
    const question = { name: 'Share this with Eastmere Trust?' };
    const confirm = await screen.findByRole('dialog', question);
    await user.click(within(confirm).getByRole('button', { name: 'Approve and share' }));
    await user.type(await screen.findByLabelText(/Password/), 'a synthetic password');
    await user.type(screen.getByLabelText(/code/i), '123456');
    await user.click(screen.getByRole('button', { name: /Confirm|Continue/ }));

    expect(
      await within(await screen.findByRole('dialog', question)).findByText(refusal),
    ).toBeTruthy();
  });
});

describe('asking for a profile', () => {
  it('starts from a question set, for the organisation and application the link named', async () => {
    const user = userEvent.setup();
    const APPLICATION = uuid(40);
    const sent = stubApi({
      ...session(),
      'GET /console/profile-request-templates': ok({
        templates: [
          {
            id: TEMPLATE,
            name: 'Small grants checks',
            sections: ['details'],
            documents: [asked],
            forApplicants: false,
            updatedAt: stamp,
          },
        ],
      }),
      'POST /console/profile-requests': { status: 201, body: request },
      [`GET /console/profile-requests/${REQUEST}`]: ok(request),
    });
    openConsole(
      `${AT}/requests/new?organisation=${ORGANISATION}&name=Millbrook+Youth+Theatre&application=${APPLICATION}`,
    );

    expect(await screen.findByText(/This is for the application you came from/)).toBeTruthy();
    await user.type(screen.getByLabelText('What it is for'), 'Small grants 2027');
    await user.selectOptions(screen.getByLabelText(/Start from a question set/), TEMPLATE);
    await user.type(screen.getByLabelText(/Another document/), 'Letter from a partner');
    await user.click(screen.getByRole('button', { name: 'Add document' }));
    await user.click(screen.getByRole('checkbox', { name: 'Letter from a partner' }));
    await user.click(screen.getByRole('button', { name: 'Make the request' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Request to Millbrook Youth Theatre' }),
    ).toBeTruthy();
    expect(bodyOf(sent, 'POST /console/profile-requests')).toEqual({
      organisationId: ORGANISATION,
      applicationId: APPLICATION,
      purpose: 'Small grants 2027',
      sections: ['details'],
      documents: [asked, { code: null, name: 'Letter from a partner', needed: false }],
      closesOn: null,
    });
  });

  it('drops the application when another organisation is chosen', async () => {
    const user = userEvent.setup();
    const OTHER = uuid(41);
    const sent = stubApi({
      ...session(['tenant_admin', 'programme_manager']),
      'GET /console/profile-request-templates': ok({ templates: [] }),
      'POST /console/party-search': ok(found('party.organisation', OTHER, 'Riverside Choir')),
      'POST /console/profile-requests': { status: 201, body: request },
      [`GET /console/profile-requests/${REQUEST}`]: ok(request),
    });
    openConsole(
      `${AT}/requests/new?organisation=${ORGANISATION}&name=Millbrook&application=${uuid(40)}`,
    );

    await user.click(await screen.findByRole('button', { name: /Remove/ }));
    await user.type(screen.getByRole('combobox', { name: /Organisation/ }), 'Riverside');
    await user.click(await screen.findByRole('option', { name: /Riverside Choir/ }));
    await user.type(screen.getByLabelText('What it is for'), 'Small grants 2027');
    await user.click(screen.getByRole('checkbox', { name: 'Trustees and people' }));
    await user.click(screen.getByRole('button', { name: 'Make the request' }));

    await waitFor(() => {
      expect(bodyOf(sent, 'POST /console/profile-requests')).toMatchObject({
        organisationId: OTHER,
        applicationId: null,
        sections: ['people'],
      });
    });
  });

  it('shows a code once, in groups that are easy to read out', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [`GET /console/profile-requests/${REQUEST}`]: ok(request),
      [`POST /console/profile-requests/${REQUEST}/code`]: ok({
        request,
        code: '01234-56789-ABCDE-FGHJK',
      }),
    });
    openConsole(`${AT}/requests/${REQUEST}`);

    await user.click(await screen.findByRole('button', { name: 'Make a code' }));
    const dialog = await screen.findByRole('dialog', { name: 'Make a code?' });
    await user.click(within(dialog).getByRole('button', { name: 'Make a code' }));
    expect(await screen.findByText('01234-56789-ABCDE-FGHJK')).toBeTruthy();
    expect(screen.getByText('Copy this code now. It is not shown again.')).toBeTruthy();
  });
});

describe('a profile received', () => {
  it('says what was left out, and matches somebody in it to a person on record', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(['tenant_admin', 'programme_manager']),
      [`GET /console/received-profiles/${RECEIVED}`]: ok(received),
      'POST /console/party-search': ok(found('party.person', PERSON, 'Mary Somerville')),
      [`PUT /console/received-profiles/${RECEIVED}/people/${ENTRY}`]: ok({
        ...received.people[0],
        personId: PERSON,
      }),
    });
    openConsole(`${AT}/received/${RECEIVED}`);

    const left = await screen.findByText('They left out');
    expect(left.parentElement?.textContent).toContain('Bank account evidence');
    await user.click(screen.getByRole('button', { name: 'Match Mary Somerville' }));
    const dialog = await screen.findByRole('dialog', { name: 'Match Mary Somerville' });
    await user.type(within(dialog).getByRole('combobox', { name: /Person/ }), 'Somerville');
    await user.click(await screen.findByRole('option', { name: /Mary Somerville/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Save match' }));

    expect(await screen.findByText('Matched.')).toBeTruthy();
    expect(bodyOf(sent, `PUT /console/received-profiles/${RECEIVED}/people/${ENTRY}`)).toEqual({
      personId: PERSON,
    });
  });

  it.each([
    [
      'the profile',
      `${AT}/received/${RECEIVED}`,
      {
        [`GET /console/received-profiles/${RECEIVED}`]: ok({
          ...received,
          otherOrganisation: other,
        }),
      },
    ],
    [
      'the request',
      `${AT}/requests/${REQUEST}`,
      {
        [`GET /console/profile-requests/${REQUEST}`]: ok({
          ...request,
          status: 'received',
          answeredAt: stamp,
          receivedId: RECEIVED,
          otherOrganisation: other,
        }),
      },
    ],
  ])('says on %s that it may be a different organisation', async (_, at, routes) => {
    stubApi({ ...session(['programme_manager']), ...routes });
    openConsole(at);
    expect(await screen.findByText('This may be a different organisation')).toBeTruthy();
    expect(screen.getByText('You asked').parentElement?.textContent).toContain(
      'Millbrook Youth Theatre, registered number 1123456 and 01234567',
    );
    expect(screen.getByText('The profile is for').parentElement?.textContent).toContain(
      'Quillfeather Trust, no registered number given',
    );
  });

  it('marks one in the list of requests that may be a different organisation', async () => {
    const row = Object.fromEntries(
      Object.entries(request).filter(
        ([key]) =>
          ![
            'sections',
            'documents',
            'opened',
            'askedAgain',
            'answeredAt',
            'otherOrganisation',
          ].includes(key),
      ),
    );
    stubApi({
      ...session(['programme_manager']),
      'GET /console/profile-requests': ok({
        requests: [
          { ...row, status: 'received', receivedId: RECEIVED, mayBeOther: true },
          { ...row, id: uuid(77), purpose: 'Large grants 2027' },
        ],
        nextCursor: null,
        counts: [],
      }),
    });
    openConsole(`${AT}/requests`);
    expect(await screen.findByText('Large grants 2027')).toBeTruthy();
    expect(screen.getAllByText('May be a different organisation')).toHaveLength(1);
  });

  it('says what a second copy changes since the first', async () => {
    const year = {
      endedOn: '2026-03-31',
      currency: 'GBP',
      incomeMinor: 6_120_000,
      spendingMinor: 5_000_000,
      reservesMinor: null,
      employees: null,
      volunteers: null,
      accountsChecked: 'audited',
    };
    const insurance = {
      code: 'insurance_certificate',
      name: 'Insurance certificate',
      needed: true,
    };
    const document = {
      id: uuid(78),
      title: 'Public liability',
      approvedOn: null,
      expiresOn: '2036-05-31',
      notHeld: false,
    };
    stubApi({
      ...session(['programme_manager']),
      [`GET /console/received-profiles/${RECEIVED}`]: ok({
        ...received,
        asked: ['details', 'people', 'figures'],
        sections: ['details', 'people', 'figures'],
        content: { ...received.content, figures: [year] },
        documents: [{ ...document, asked: insurance, file: null }],
        earlier: {
          id: uuid(79),
          receivedAt: '2026-11-15T10:00:00.000Z',
          sections: ['details', 'people', 'figures'],
          content: {
            ...received.content,
            figures: [
              { ...year, incomeMinor: 4_120_000, accountsChecked: 'examined' },
              { ...year, endedOn: '2025-03-31', incomeMinor: 3_900_000 },
            ],
          },
          people: [
            ...received.people.map(({ name, role, isTrustee, isMainContact, isSignatory }) => ({
              name,
              role,
              isTrustee,
              isMainContact,
              isSignatory,
              startedOn: null,
            })),
            {
              name: 'Wilf Tansley',
              role: 'Treasurer',
              isTrustee: true,
              isMainContact: false,
              isSignatory: false,
              startedOn: null,
            },
          ],
          documents: [{ ...document, expiresOn: '2026-05-31', sameFile: true }],
        },
      }),
    });
    openConsole(`${AT}/received/${RECEIVED}`);
    expect(
      await screen.findByRole('heading', { name: 'Changed since the copy of 15 November 2026' }),
    ).toBeTruthy();
    const rows = within(screen.getByRole('table', { name: 'What this copy says differently' }))
      .getAllByRole('row')
      .slice(1)
      .map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ['Wilf Tansley', 'Treasurer, trustee', 'Not listed'],
      ['Year to 31 March 2026: income', '£41,200', '£61,200'],
      ['Year to 31 March 2026: accounts', 'Independently examined', 'Audited'],
      ['Year to 31 March 2025', 'Income £39,000', 'Not listed'],
      ['Insurance certificate: good until', '31 May 2026', '31 May 2036Same file as before'],
    ]);
  });
});

describe('a change somebody else made first', () => {
  const stale = { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } };
  /** The copy each save said it was made from. */
  const openedAts = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === 'PUT')
      .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
  /** Refused the first time, and saved the second. */
  const once = (after: unknown) => {
    let told = false;
    return () => {
      if (told) return ok(after);
      told = true;
      return stale;
    };
  };

  it('is said on the details, which keep what was typed, and a second press saves', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${PROFILE}`]: ok(profile),
      [`PUT ${PROFILE}`]: once(details),
    });
    openConsole(`${AT}/profile/edit`);
    const purpose = await screen.findByLabelText<HTMLTextAreaElement>(/^What you are for/);
    await user.type(purpose, 'A warm meal.');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(purpose.value).toBe('A warm meal.');
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => {
      expect(openedAts()).toEqual([stamp, null]);
    });
    expect(bodyOf(sent, `PUT ${PROFILE}`)).toMatchObject({ purpose: 'A warm meal.' });
  });

  it('is said on what goes in a share, whose choices stay as they were ticked', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [`GET ${PROFILE}`]: ok(profile),
      [`GET /console/profile-shares/${SHARE}`]: ok(share),
      [`PUT /console/profile-shares/${SHARE}`]: once(share),
    });
    openConsole(`${AT}/shares/${SHARE}`);
    const people = await screen.findByRole<HTMLInputElement>('checkbox', {
      name: 'Trustees and people',
    });
    await user.click(people);
    await user.click(screen.getByRole('button', { name: 'Save choices' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(people.checked).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Save choices' }));
    expect(await screen.findByText(/Choices saved/)).toBeTruthy();
    expect(openedAts()).toEqual([stamp, null]);
  });
});
