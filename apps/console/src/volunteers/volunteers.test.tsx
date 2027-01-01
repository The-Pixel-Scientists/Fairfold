// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Volunteers screens, over answers captured from the demo funder
// (test/fixtures/volunteers), which apps/api checks against the contracts.

import { staleProblem } from '@pixel-scientists/domain/api';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import answers from '../../../../test/fixtures/volunteers/console.json' with { type: 'json' };
import { openedAts } from '../platform/settings/testing.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VOLUNTEER = uuid(2);
const PAST_SHIFT = uuid(3);
const CLAIM = uuid(5);

const ok = (body: unknown): Reply => ({ status: 200, body });
const BASE = '/console/volunteering';
const read = `GET ${BASE}`;

type Roles = NonNullable<Parameters<typeof consoleSession>[0]>['roles'];

/** Every read the demo funder answered, with whatever a test says instead. */
function stub(
  more: Record<string, Reply | ((body: unknown) => Reply)> = {},
  roles: Roles = ['volunteer_coordinator'],
) {
  return stubApi({
    'GET /auth/session': ok(consoleSession({ modules: ['grants', 'volunteers'], roles })),
    ...Object.fromEntries(Object.entries(answers).map(([key, body]) => [key, ok(body)])),
    ...more,
  });
}

const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });

/** The settings before anybody has set the tool up: suggestions that share one made-up id. */
function suggestions(settings: object) {
  const NEW = '00000000-0000-0000-0000-000000000000';
  return Object.fromEntries(
    Object.entries({ ...settings, setUp: false }).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.map((item: object) => ({ ...item, id: NEW })) : value,
    ]),
  );
}

beforeEach(() => {
  // The day the answers were captured, so what is past and to come is as it was.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T11:30:00Z') });
});

describe('the overview', () => {
  it('says what is waiting, each with a link to the list it counts', async () => {
    stub();
    openConsole('/northfield/volunteers');

    await heading('Volunteers');
    const link = await screen.findByRole('link', { name: 'Hours to confirm' });
    expect(link).toHaveProperty('search', '?mine=yes');
    expect(within(link.closest('li') ?? link).getByText('4')).toBeTruthy();
    // Nothing of that kind is waiting, so it does not take up a line.
    expect(screen.queryByRole('link', { name: 'Never asked for' })).toBeNull();
  });

  it('offers the suggested set-up to an organisation that has none', async () => {
    const user = userEvent.setup();
    const overview = answers[`GET ${BASE}/overview`];
    let setUp = false;
    const sent = stub(
      {
        [`${read}/overview`]: () => ok({ ...overview, setUp }),
        [`POST ${BASE}/settings`]: () => {
          setUp = true;
          return ok(answers[`GET ${BASE}/settings`]);
        },
      },
      ['tenant_admin'],
    );
    openConsole('/northfield/volunteers');

    await user.click(await screen.findByRole('button', { name: 'Use the suggested set-up' }));
    expect(await screen.findByRole('link', { name: 'Hours to confirm' })).toBeTruthy();
    expect(sent.some(({ key }) => key === `POST ${BASE}/settings`)).toBe(true);
  });
});

describe('before volunteering is set up', () => {
  const settings = ok(suggestions(answers[`GET ${BASE}/settings`]));

  it('offers no check to filter by, as none is asked for yet', async () => {
    stub({ [`${read}/settings`]: settings });
    openConsole('/northfield/volunteers/checks');
    const filter = await screen.findByRole('combobox', { name: 'What is asked for' });
    expect(within(filter).getAllByRole('option')).toHaveLength(1);
  });

  it('says a claim has to wait, instead of a form with kinds nobody has agreed', async () => {
    stub({ [`${read}/settings`]: settings }, ['tenant_admin', 'volunteer_coordinator']);
    openConsole('/northfield/volunteers/expenses/new');
    expect(await screen.findByText('Volunteering is not set up yet')).toBeTruthy();
    expect(within(screen.getByRole('main')).queryByRole('combobox')).toBeNull();
  });
});

describe('the list of volunteers', () => {
  it('sends a name searched for in the body, and never puts it in an address', async () => {
    const user = userEvent.setup();
    const sent = stub();
    openConsole('/northfield/volunteers/people');

    await user.type(await screen.findByLabelText('Name or email'), 'Garbutt');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(sent.at(-1)).toEqual({
        key: `POST ${BASE}/volunteers/search`,
        body: { search: 'Garbutt' },
      });
    });
    expect(window.location.href).not.toContain('Garbutt');
    expect(sent.some(({ key }) => key.includes('Garbutt'))).toBe(false);
  });
});

describe('bringing in the people who volunteer already', () => {
  const CHECK = `POST ${BASE}/volunteer-imports/check`;
  const BRING = `POST ${BASE}/volunteer-imports`;
  const PATH = '/northfield/volunteers/people/import';
  const [BUDDY, STEWARD, ACTIVE] = [uuid(1), uuid(18), uuid(115)];
  const FILE = [
    'Volunteer,E-mail,Role,Start date',
    'Ada Morgan,ada@example.org,Digital buddy,01/05/2019',
    'Noor Haddad,noor@example.org,Steward,2020-02-01',
    'Noor Haddad,noor@example.org,digital buddy,2021-02-01',
    'Sam Okoro,,Steward,',
    'Ivy Chen,ivy@example.org,Steward,01/02/20',
    'Lee Park,lee@example.org,Digital buddy,2018-01-01',
  ].join('\n');
  const none = { person: null, by: 'none', left: false, roles: [] };
  const found = {
    mayAddPeople: true,
    rows: [
      { ...none, person: { id: uuid(901), name: 'Ada Morgan' }, by: 'email' },
      none,
      none,
      { ...none, person: { id: uuid(902), name: 'Sam Okoro' }, by: 'name' },
      {
        ...none,
        person: { id: uuid(903), name: 'Lee Park' },
        by: 'email',
        roles: [{ id: BUDDY, kind: 'active' }],
      },
    ],
  };
  const add = async (user: ReturnType<typeof userEvent.setup>) => {
    openConsole(PATH);
    await user.upload(
      await screen.findByLabelText('CSV file'),
      new File([FILE], 'volunteers.csv', { type: 'text/csv' }),
    );
    await screen.findByText('Which column holds what?');
  };

  it('reads a file, asks what its words for roles mean, and adds those a person keeps', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [CHECK]: ok(found),
      [BRING]: { status: 201, body: { people: 2, skipped: 0 } },
    });
    await add(user);

    // A word that is a role's own title is matched, and the other one is asked about.
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(await screen.findAllByText('Choose the role it means.')).not.toHaveLength(0);
    await user.selectOptions(screen.getByLabelText(/“Steward” means/), 'Event steward');
    await user.type(screen.getByLabelText(/^Volunteering since, where/), '2022-01-01');
    await user.click(screen.getByRole('button', { name: 'Check the file' }));

    // Noor is in two roles, and is one volunteer.
    const summary = await screen.findByText('3 volunteers to add');
    // The button that checked the file has gone, so the keyboard goes to what was found.
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement?.contains(summary)).toBe(true);
    expect(sent.find(({ key }) => key === CHECK)?.body).toEqual({
      rows: [
        { name: 'Ada Morgan', email: 'ada@example.org' },
        { name: 'Noor Haddad', email: 'noor@example.org' },
        { name: 'Noor Haddad', email: 'noor@example.org' },
        { name: 'Sam Okoro', email: '' },
        { name: 'Lee Park', email: 'lee@example.org' },
      ],
    });
    expect(screen.getByText(/^Row 6: “01\/02\/20” is not a day we can read/)).toBeTruthy();
    expect(screen.getByText('In this role already')).toBeTruthy();
    expect(screen.getByText(/stage “Active”.*1 person will be added to CRM/)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Row 5, add as'), 'Leave this row out');
    await user.click(screen.getByRole('button', { name: 'Add 2 volunteers' }));
    expect(await screen.findByText('2 volunteers added from volunteers.csv')).toBeTruthy();
    const noor = { firstName: 'Noor', lastName: 'Haddad', email: 'noor@example.org' };
    expect(sent.find(({ key }) => key === BRING)?.body).toEqual({
      stageId: ACTIVE,
      rows: [
        { personId: uuid(901), newPerson: null, roleId: BUDDY, sinceOn: '2019-05-01' },
        { personId: null, newPerson: noor, roleId: STEWARD, sinceOn: '2020-02-01' },
        { personId: null, newPerson: noor, roleId: BUDDY, sinceOn: '2021-02-01' },
      ],
    });
  });

  it('leaves out who a person has to look at: left, applied, not in CRM, or one name twice', async () => {
    const user = userEvent.setup();
    stub({
      [CHECK]: ok({
        mayAddPeople: false,
        rows: [
          { ...found.rows[0], left: true },
          none,
          { ...found.rows[0], roles: [{ id: BUDDY, kind: 'applying' }] },
          { ...none, by: 'several' },
          none,
        ],
      }),
    });
    await add(user);
    await user.selectOptions(screen.getByLabelText(/“Steward” means/), 'Event steward');
    await user.type(screen.getByLabelText(/^Volunteering since, where/), '2022-01-01');
    await user.click(screen.getByRole('button', { name: 'Check the file' }));

    expect(await screen.findByText('Nobody to add')).toBeTruthy();
    expect(screen.getByText('Has left, so record that they are back by hand')).toBeTruthy();
    expect(
      screen.getByText('Asked for this role already, so answer their application'),
    ).toBeTruthy();
    expect(screen.getByText('More than one person has this name')).toBeTruthy();
    expect(screen.getByText(/3 rows are for people not in CRM/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
  });

  it('asks for the role and the day a file leaves out', async () => {
    const user = userEvent.setup();
    const sent = stub({ [CHECK]: ok(found) });
    openConsole(PATH);
    await user.upload(
      await screen.findByLabelText('CSV file'),
      new File(['Volunteer\nAda Morgan'], 'v.csv'),
    );
    await screen.findByText('Which column holds what?');
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(await screen.findAllByText('Choose the role they are all in.')).not.toHaveLength(0);
    await user.selectOptions(screen.getByLabelText('Role everyone is in'), 'Digital buddy');
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(
      await screen.findAllByText('Enter the day they started, as the file does not say.'),
    ).not.toHaveLength(0);
    expect(sent.some(({ key }) => key === CHECK)).toBe(false);
  });

  it('asks for a role first where there is none to add anybody to', async () => {
    stub({ [`${read}/roles`]: ok({ roles: [] }) });
    openConsole(PATH);
    expect(await screen.findByText('Make a role first')).toBeTruthy();
  });
});

describe('a volunteer’s page', () => {
  const volunteer = answers[`GET ${BASE}/volunteers/${VOLUNTEER}` as never] as {
    involvements: { id: string; readiness: { met: boolean; good: number }[] }[];
  };

  it('says when someone applied until they are taken on (#490)', async () => {
    const applying = { id: uuid(900), name: 'Applied', kind: 'applying' };
    stub({
      [`${read}/volunteers/${VOLUNTEER}`]: ok({
        ...volunteer,
        involvements: volunteer.involvements.map((one) => ({ ...one, stage: applying })),
      }),
    });
    openConsole(`/northfield/volunteers/people/${VOLUNTEER}`);
    expect(await screen.findByText(/Applied on \d/)).toBeTruthy();
    expect(screen.queryByText(/Volunteering since/)).toBeNull();
  });

  it('says what is missing before moving someone on, and moves them only once told to', async () => {
    const user = userEvent.setup();
    const [first, ...others] = volunteer.involvements;
    const short = {
      ...volunteer,
      involvements: [
        {
          ...first,
          stage: { id: uuid(900), name: 'References and checks', kind: 'applying' },
          readiness: first?.readiness.map((item) => ({ ...item, met: false, good: 0 })),
        },
        ...others,
      ],
    };
    const move = `POST ${BASE}/involvements/${first?.id ?? ''}/move`;
    const sent = stub({
      [`${read}/volunteers/${VOLUNTEER}`]: ok(short),
      [move]: (body) =>
        (body as { goAhead: boolean }).goAhead
          ? ok(volunteer)
          : problem(400, 'Something is missing.', [
              { field: 'body.goAhead', message: 'Something this role asks for is missing.' },
            ]),
    });
    openConsole(`/northfield/volunteers/people/${VOLUNTEER}`);

    await user.click((await screen.findAllByRole('button', { name: /^Move on/ }))[0] as Element);
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Stage'), 'Active');
    expect(within(dialog).getByText('Volunteer agreement: 0 of 1')).toBeTruthy();
    await user.click(within(dialog).getByRole('checkbox', { name: /Move them anyway/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.filter(({ key }) => key === move).map(({ body }) => body)).toEqual([
      expect.objectContaining({ goAhead: true }),
    ]);
  });

  it('shows no way to change anything to someone who may only read', async () => {
    stub({}, ['programme_manager']);
    openConsole(`/northfield/volunteers/people/${VOLUNTEER}`);
    await heading(/./);
    expect(screen.queryByRole('button', { name: /^Move on/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record leaving' })).toBeNull();
  });
});

describe('a role', () => {
  it('still shows whoever left while looking after it, so it can be handed on', async () => {
    const user = userEvent.setup();
    const role = `/roles/${uuid(1)}`;
    const held = answers[`${read}${role}` as never] as object;
    const lead = { id: uuid(98), name: 'Someone who has left' };
    const sent = stub({
      [`${read}${role}`]: ok({ ...held, lead }),
      [`PUT ${BASE}${role}`]: ok(held),
    });
    openConsole(`/northfield/volunteers${role}/edit`);
    const box = await screen.findByLabelText<HTMLSelectElement>('Who looks after it (optional)');
    expect(box.selectedOptions[0]?.text).toBe('Someone who has left');
    await user.selectOptions(box, 'No one yet');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toMatchObject({ leadId: null });
    });
  });
});

describe('hours', () => {
  it('of someone whose record was cleared stay, with nobody to open', async () => {
    const page = answers[`GET ${BASE}/hours`];
    const [first] = page.items;
    stub({
      [`${read}/hours`]: ok({
        ...page,
        items: [{ ...first, person: { personId: null, name: null, current: false } }],
      }),
    });
    openConsole('/northfield/volunteers/hours');
    const [name] = await screen.findAllByText('Someone no longer on record');
    expect(name?.closest('a')).toBeNull();
  });

  it('can choose only the entries waiting to be confirmed, and confirms them together', async () => {
    const user = userEvent.setup();
    const settle = `POST ${BASE}/hours/settle`;
    const sent = stub({ [settle]: ok({ settled: 4 }) });
    openConsole('/northfield/volunteers/hours');

    await user.click(await screen.findByRole('checkbox', { name: 'Select all on this page' }));
    const { items } = answers[`GET ${BASE}/hours`];
    const waiting = items.filter(({ status }) => status === 'logged');
    expect(waiting.length).toBeLessThan(items.length);
    expect(screen.getAllByRole('checkbox')).toHaveLength(waiting.length + 1);

    await user.click(screen.getByRole('button', { name: 'Confirm hours' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm hours' }),
    );
    await waitFor(() => {
      expect(sent.find(({ key }) => key === settle)?.body).toEqual({
        ids: waiting.map(({ id }) => id),
        outcome: 'confirm',
        note: '',
      });
    });
  });

  it('point out a shift that day and a day before they started', async () => {
    const page = answers[`GET ${BASE}/hours`];
    const [first] = page.items;
    stub({
      [`${read}/hours`]: ok({
        ...page,
        items: [{ ...first, shiftMinutes: 120, beforeStart: true }],
      }),
    });
    openConsole('/northfield/volunteers/hours');
    expect(await screen.findByText(/^2 hours from a shift that day is already/)).toBeTruthy();
    expect(screen.getByText(/^This is before the day they started/)).toBeTruthy();
  });

  it('say who confirms them, and leave out of the choice what waits for a colleague', async () => {
    const page = answers[`GET ${BASE}/hours`];
    const waiting = page.items.filter(({ status }) => status === 'logged');
    const [first] = waiting;
    stub({
      [`${read}/hours`]: ok({
        ...page,
        leadConfirms: true,
        items: page.items.map((item) =>
          item.id === first?.id
            ? { ...item, waitsFor: { id: uuid(900), name: 'Sam Example' } }
            : item,
        ),
      }),
    });
    openConsole('/northfield/volunteers/hours');
    expect(await screen.findByText('Sam Example confirms these')).toBeTruthy();
    // One for each of the others that wait, and one for them all.
    expect(screen.getAllByRole('checkbox')).toHaveLength(waiting.length);
    await userEvent.selectOptions(screen.getByLabelText('Who confirms them'), 'yes');
    await waitFor(() => {
      expect(window.location.search).toBe('?mine=yes');
    });
  });
});

describe('a shift that has been', () => {
  it('records everyone as having come, with the time the shift took', async () => {
    const user = userEvent.setup();
    const shift = answers[`GET ${BASE}/shifts/${PAST_SHIFT}` as never] as {
      bookings: { id: string }[];
    };
    const save = `PUT ${BASE}/shifts/${PAST_SHIFT}/attendance`;
    const sent = stub({ [save]: ok(shift), [save.replace('PUT', 'POST')]: ok(shift) });
    openConsole(`/northfield/volunteers/shifts/${PAST_SHIFT}`);

    await user.click(await screen.findByRole('button', { name: 'Mark everyone else as came' }));
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));
    await screen.findByText(/Attendance is saved/);
    expect(sent.find(({ key }) => key.endsWith('/attendance'))?.body).toEqual({
      people: shift.bookings.map(({ id }) => ({
        bookingId: id,
        status: 'attended',
        minutes: 120,
      })),
    });
  });
});

describe('attendance saved by two people (#1213)', () => {
  it('says which copy it was made from, and is told once when that has changed', async () => {
    const user = userEvent.setup();
    const shift = answers[`GET ${BASE}/shifts/${PAST_SHIFT}` as never] as {
      attendanceUpdatedAt: string;
    };
    stub({
      [`POST ${BASE}/shifts/${PAST_SHIFT}/attendance`]: {
        status: staleProblem.status,
        body: { ...staleProblem, requestId: 'req_test' },
      },
    });
    openConsole(`/northfield/volunteers/shifts/${PAST_SHIFT}`);
    await user.click(await screen.findByRole('button', { name: 'Mark everyone else as came' }));
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));
    await waitFor(() => {
      expect(openedAts('POST')).toEqual([shift.attendanceUpdatedAt, null]);
    });
  });
});

describe('an expense claim', () => {
  const claim = answers[`GET ${BASE}/claims/${CLAIM}` as never] as {
    approval: Record<string, unknown>;
  };

  it('is approved after a check, by someone who may', async () => {
    const user = userEvent.setup();
    const decide = `POST ${BASE}/claims/${CLAIM}/decide`;
    const sent = stub(
      { [decide]: ok({ ...claim, status: 'approved', approval: { ...claim.approval } }) },
      ['tenant_admin'],
    );
    openConsole(`/northfield/volunteers/expenses/${CLAIM}`);

    await user.click(await screen.findByRole('button', { name: 'Approve claim' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve claim' }),
    );
    await waitFor(() => {
      expect(sent.find(({ key }) => key === decide)?.body).toEqual({ outcome: 'approve' });
    });
  });

  it('says what to look at twice, and what it said before it was sent back', async () => {
    stub({
      [`${read}/claims/${CLAIM}`]: ok({
        ...claim,
        warnings: [
          { kind: 'repeated', line: 'Travel, 12 December 2026: £18' },
          { kind: 'above_usual', line: null },
        ],
        before: {
          changedAt: '2026-12-20T10:00:00.000Z',
          lines: ['Mileage, 600 miles, 12 December 2026: £270'],
          returnNote: 'Which road did you take?',
        },
      }),
    });
    openConsole(`/northfield/volunteers/expenses/${CLAIM}`);
    expect(await screen.findByText(/^Travel, 12 December 2026: £18. The same amount/)).toBeTruthy();
    expect(screen.getByText(/more than four times what they usually claim/)).toBeTruthy();
    const before = within(
      screen.getByRole('region', { name: 'What it said before it was sent back' }),
    );
    expect(before.getByText('Mileage, 600 miles, 12 December 2026: £270')).toBeTruthy();
    expect(before.getByText(/Which road did you take\?$/)).toBeTruthy();
  });

  it('asks about receipts only for what comes with one (#490)', async () => {
    const user = userEvent.setup();
    stub({
      [`${read}/claims/${CLAIM}`]: ok({ ...claim, status: 'claimed', approval: null }),
    });
    openConsole(`/northfield/volunteers/expenses/${CLAIM}`);
    await user.click(await screen.findByRole('button', { name: 'Check claim' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Check this claim' }));
    expect(dialog.getAllByRole('checkbox')).toHaveLength(1);
    expect(dialog.getByRole('checkbox', { name: /^Parking/ })).toBeTruthy();
    expect(dialog.getByText(/^Mileage, .*88 miles/)).toBeTruthy();
  });

  const receipt = {
    id: uuid(901),
    name: 'car-park.pdf',
    type: 'application/pdf',
    bytes: 240_000,
    uploadedAt: '2026-12-21T10:00:00.000Z',
  };
  const REMOVE = `DELETE ${BASE}/claims/${CLAIM}/receipts/${receipt.id}`;

  it('shows the receipts beside the claim and again while checking it, and takes one out', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [`${read}/claims/${CLAIM}`]: ok({
        ...claim,
        status: 'claimed',
        approval: null,
        receipts: [receipt],
      }),
      [REMOVE]: { status: 204, body: undefined },
    });
    openConsole(`/northfield/volunteers/expenses/${CLAIM}`);
    const link = await screen.findByRole('link', { name: 'car-park.pdf' });
    expect(link.getAttribute('href')).toBe(`/api${BASE}/claims/${CLAIM}/receipts/${receipt.id}`);

    await user.click(screen.getByRole('button', { name: 'Check claim' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Check this claim' }));
    expect(dialog.getByRole('link', { name: 'car-park.pdf' })).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Remove car-park.pdf' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove receipt' }),
    );
    expect(await screen.findByText('car-park.pdf is removed.')).toBeTruthy();
    expect(sent.some(({ key }) => key === REMOVE)).toBe(true);
    expect(screen.queryByRole('link', { name: 'car-park.pdf' })).toBeNull();
  });

  it('keeps the receipts as they are once approval is asked for', async () => {
    stub({ [`${read}/claims/${CLAIM}`]: ok({ ...claim, receipts: [receipt] }) });
    openConsole(`/northfield/volunteers/expenses/${CLAIM}`);
    expect(await screen.findByRole('link', { name: 'car-park.pdf' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a receipt' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('offers no decision to the member who checked it', async () => {
    stub({
      [`${read}/claims/${CLAIM}`]: ok({
        ...claim,
        approval: { ...claim.approval, canDecide: false, own: true },
      }),
    });
    openConsole(`/northfield/volunteers/expenses/${CLAIM}`);
    await screen.findByRole('heading', { level: 1, name: /expenses$/ });
    expect(screen.queryByRole('button', { name: 'Approve claim' })).toBeNull();
  });
});

describe('settings', () => {
  const settings = answers[`GET ${BASE}/settings`];
  const save = `PUT ${BASE}/settings`;

  it('says what each stage does, and opens one to change it', async () => {
    const user = userEvent.setup();
    const sent = stub({ [save]: ok(settings) }, ['tenant_admin']);
    openConsole('/northfield/volunteers/settings');

    await heading('Volunteering settings');
    const change = await screen.findByRole('button', { name: 'Change Active' });
    expect(change.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText(/Warns if something is missing\. \d+ people here now\./)).toBeTruthy();

    await user.click(change);
    const name = screen.getByDisplayValue('Active');
    await user.clear(name);
    await user.type(name, 'Volunteering');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('The settings are saved.')).toBeTruthy();

    const body = sent.find(({ key }) => key === save)?.body as { stages: object[] };
    expect(body.stages.map((stage) => Object.keys(stage).sort())).toEqual(
      settings.stages.map(() => ['gate', 'id', 'kind', 'name', 'portalWords']),
    );
    expect(body.stages[3]).toMatchObject({ name: 'Volunteering', gate: 'warn' });
  });

  it('points out a mileage rate that looks like a slipped decimal point (#1091)', async () => {
    const user = userEvent.setup();
    stub({}, ['tenant_admin']);
    openConsole('/northfield/volunteers/settings');
    // Mileage is the first of the kinds of expense.
    const [rate] = await screen.findAllByLabelText('Rate for one (optional)');
    if (rate === undefined) throw new Error('No rate to change.');
    expect(screen.queryByText(/Check the decimal point/)).toBeNull();
    await user.clear(rate);
    await user.type(rate, '45');
    expect(screen.getByText(/^This is more than £1 for each mile/)).toBeTruthy();
  });

  it('opens an entry the API refused, so its error can be read and reached', async () => {
    const user = userEvent.setup();
    stub(
      {
        [save]: problem(400, 'Check the settings.', [
          { field: 'body.requirements.1.validMonths', message: 'Enter a whole number of months.' },
        ]),
      },
      ['tenant_admin'],
    );
    openConsole('/northfield/volunteers/settings');

    await screen.findByRole('button', { name: 'Change Criminal record check' });
    expect(screen.queryByLabelText('Months it stays good for (optional)')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    await user.click(
      within(summary).getByRole('link', { name: 'Enter a whole number of months.' }),
    );
    expect(document.activeElement).toBe(
      screen.getByLabelText('Months it stays good for (optional)'),
    );
  });

  it('say how many people a shorter keeping time clears, and save only once that is agreed', async () => {
    const user = userEvent.setup();
    const count = `${read}/settings/keeping?years=6`;
    const sent = stub({ [save]: ok(settings), [count]: ok({ people: 14, unsettled: 1 }) }, [
      'tenant_admin',
    ]);
    openConsole('/northfield/volunteers/settings');

    await user.type(await screen.findByLabelText(/^Years to keep/), '6');
    const press = () => user.click(screen.getByRole('button', { name: 'Save settings' }));
    await press();
    const dialog = await screen.findByRole('dialog', { name: 'Clear 14 people’s records?' });
    expect(within(dialog).getByText(/1 of them has a claim to settle/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Go back' }));
    expect(sent.some(({ key }) => key === save)).toBe(false);

    await press();
    await user.click(await screen.findByRole('button', { name: 'Save and clear them' }));
    expect(await screen.findByText('The settings are saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === save)?.body).toMatchObject({ rules: { keepYears: 6 } });
  });

  it('leave it to an administrator to say whether staff may place themselves', async () => {
    const label = /^Staff who volunteer can add themselves/;
    stub({}, ['volunteer_coordinator']);
    openConsole('/northfield/volunteers/settings');
    expect(await screen.findByText(/An administrator can change this\.$/)).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: label })).toBeNull();
    cleanup();

    const user = userEvent.setup();
    const sent = stub({ [save]: ok(settings) }, ['tenant_admin']);
    openConsole('/northfield/volunteers/settings');
    await user.click(await screen.findByRole('checkbox', { name: label }));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('The settings are saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === save)?.body).toMatchObject({ rules: { ownMoves: true } });
  });

  it('are not shown to someone who may not change them', async () => {
    stub();
    openConsole('/northfield/volunteers/settings');
    await heading(/./);
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
  });
});
