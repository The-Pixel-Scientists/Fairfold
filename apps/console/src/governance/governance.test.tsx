// SPDX-License-Identifier: AGPL-3.0-or-later

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, stale, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const BOARD = uuid(1);
const PANEL = uuid(2);
const MEETING = uuid(3);
const stamp = '2026-12-01T09:00:00.000Z';

const board = {
  id: BOARD,
  name: 'Trustees',
  kind: 'Board',
  parentId: null,
  description: 'Sets strategy and approves the largest awards.',
  quorum: 5,
  conflictRule: 'warn',
  archivedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const panel = { ...board, id: PANEL, name: 'Grants panel', kind: 'Panel', parentId: BOARD };

const meetingRow = {
  id: MEETING,
  boardId: BOARD,
  title: 'Winter meeting',
  heldOn: '2026-12-01',
  location: 'Room 1',
  status: 'planned',
  minutesApprovedAt: null,
};

const meeting = {
  ...meetingRow,
  minutes: '',
  agenda: [{ id: uuid(4), title: 'Awards over the limit', notes: '' }],
  createdAt: stamp,
  updatedAt: stamp,
};

const decision = {
  id: uuid(5),
  boardId: BOARD,
  meetingId: MEETING,
  title: 'Award to the lunch club',
  text: 'Approved as recommended.',
  outcome: 'Approved',
  decidedOn: '2026-12-01',
  votes: { for: 6, against: 1, abstained: 0 },
  namedVotes: [],
  subjects: [],
  proposed: false,
  createdAt: stamp,
  updatedAt: stamp,
};

const rule = {
  id: uuid(6),
  duty: 'Approve a grant award',
  action: 'award',
  ceilingMinor: 1_000_000,
  currency: 'GBP',
  approvers: 1,
  holderKind: 'role',
  holder: 'programme_manager',
  holderName: 'Programme manager',
  note: '',
  endsOn: null,
  daysLeft: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const PERSON = uuid(20);
const OTHER = uuid(21);

const seat = {
  id: uuid(22),
  boardId: BOARD,
  personId: PERSON,
  personName: 'Mary Somerville',
  role: 'Chair',
  startedOn: '2026-01-01',
  endedOn: null,
  termEndsOn: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const otherSeat = { ...seat, id: uuid(23), personId: OTHER, personName: null, role: 'Member' };

const interest = {
  id: uuid(24),
  personId: PERSON,
  personName: 'Mary Somerville',
  organisationId: null,
  organisationName: null,
  nature: 'Role with another organisation',
  summary: 'Trustee of the lunch club.',
  declaredOn: '2026-11-01',
  endedOn: null,
  createdAt: stamp,
  updatedAt: stamp,
};

/** The platform search's answer for a term: one person. */
const found = {
  audience: 'staff',
  groups: [
    {
      module: 'party',
      results: [{ kind: 'party.person', id: PERSON, label: 'Mary Somerville' }],
      more: false,
    },
  ],
};

const holders = {
  roles: [
    { id: 'programme_manager', name: 'Programme manager', approves: ['award', 'variation'] },
    { id: 'tenant_admin', name: 'Administrator', approves: [] },
  ],
  teams: [{ id: uuid(7), name: 'Finance team' }],
  boards: [{ id: BOARD, name: 'Trustees' }],
};

const api = {
  boards: 'GET /console/boards',
  board: `GET /console/boards/${BOARD}`,
  meetings: `GET /console/boards/${BOARD}/meetings`,
  decisions: `GET /console/boards/${BOARD}/decisions`,
  members: `GET /console/boards/${BOARD}/members`,
  addMember: `POST /console/boards/${BOARD}/members`,
  search: 'POST /console/search',
  interests: 'GET /console/declared-interests',
  createInterest: 'POST /console/declared-interests',
  meeting: `GET /console/board-meetings/${MEETING}`,
  comments: `GET /console/board-meetings/${MEETING}/comments`,
  approveMinutes: `POST /console/board-meetings/${MEETING}/approve-minutes`,
  saveMeeting: `PUT /console/board-meetings/${MEETING}`,
  createBoard: 'POST /console/boards',
  createDecision: 'POST /console/board-decisions',
  rules: 'GET /console/delegation-rules',
  holders: 'GET /console/delegation-holders',
  createRule: 'POST /console/delegation-rules',
};

const noAttendance = { since: '2025-12-01', held: 0, people: [] };

const quietOverview = {
  today: '2026-12-03',
  upcoming: [],
  unfinished: [],
  unfinishedCount: 0,
  proposals: [],
  meetingsThisYear: 0,
  decisionsThisYear: 0,
  delegationsEnding: [],
};

/** An administrator who also holds a role that reads the shared record. */
const FINDS_PEOPLE = ['tenant_admin', 'programme_manager'];

const session = (roles: readonly string[] = ['tenant_admin']) => ({
  'GET /auth/session': ok(
    consoleSession({ modules: ['grants', 'governance'], roles: [...roles] as never }),
  ),
  'GET /console/terms-ending': ok({ seats: [] }),
  'GET /console/governance-overview': ok(quietOverview),
  [`GET /console/boards/${BOARD}/attendance`]: ok(noAttendance),
  [`GET /console/boards/${BOARD}/proposals`]: ok({ today: '2026-12-03', proposals: [] }),
  [`GET /console/board-meetings/${MEETING}/attendance`]: ok({
    people: [],
    updatedAt: '2026-12-01T10:00:00.000Z',
  }),
  [api.comments]: ok({ comments: [], open: true }),
});

const boardReads = () => ({
  [api.boards]: ok({ boards: [panel, board] }),
  [api.board]: ok(board),
  [api.meetings]: ok({ meetings: [{ ...meetingRow, decisionCount: 1, commentCount: 2 }] }),
  [api.decisions]: ok({ decisions: [decision] }),
  [api.members]: ok({ members: [] }),
});

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the boards list', () => {
  it('lists each group with its own kind and what it reports to', async () => {
    stubApi({ ...session(), [api.boards]: ok({ boards: [panel, board] }) });
    openConsole('/northfield/governance');

    expect(await heading('Governance')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Boards and groups, one row for each' });
    const row = within(table).getByRole('row', { name: /Grants panel/ }).textContent;
    expect(row).toContain('Panel');
    expect(row).toContain('Trustees');
    expect(screen.getByRole('link', { name: 'Delegated authority' }).getAttribute('href')).toBe(
      '/northfield/governance/delegations',
    );
  });

  it('adds a group of any kind, and opens it', async () => {
    const user = userEvent.setup();
    const made = { ...board, id: uuid(8), name: 'Youth voice', kind: 'Advisory circle' };
    const sent = stubApi({
      ...session(),
      [api.boards]: ok({ boards: [board] }),
      [api.createBoard]: { status: 201, body: made },
      [`GET /console/boards/${made.id}`]: ok(made),
      [`GET /console/boards/${made.id}/members`]: ok({ members: [] }),
      [`GET /console/boards/${made.id}/meetings`]: ok({ meetings: [] }),
      [`GET /console/boards/${made.id}/decisions`]: ok({ decisions: [] }),
      [`GET /console/boards/${made.id}/attendance`]: ok(noAttendance),
      [`GET /console/boards/${made.id}/proposals`]: ok({ today: '2026-12-03', proposals: [] }),
    });
    openConsole('/northfield/governance');

    await user.click(await screen.findByRole('button', { name: 'Add a board or group' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a board or group' });
    await user.type(within(dialog).getByLabelText('Name'), 'Youth voice');
    await user.clear(within(dialog).getByLabelText('Kind of group'));
    await user.type(within(dialog).getByLabelText('Kind of group'), 'Advisory circle');
    await user.selectOptions(within(dialog).getByLabelText(/Reports to/), BOARD);
    await user.click(within(dialog).getByRole('button', { name: 'Add group' }));

    expect(await heading('Youth voice')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.createBoard)?.body).toEqual({
      name: 'Youth voice',
      kind: 'Advisory circle',
      parentId: BOARD,
      description: '',
      quorum: null,
      conflictRule: 'warn',
    });
  });

  it('shows a reader the groups without the controls', async () => {
    stubApi({ ...session(['analyst']), [api.boards]: ok({ boards: [] }) });
    openConsole('/northfield/governance');

    expect(await screen.findByText('No boards or groups yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a board or group' })).toBeNull();
  });
});

describe('a board', () => {
  it('shows its meetings and decisions, and records a decision made outside a meeting', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      ...boardReads(),
      [api.createDecision]: { status: 201, body: { ...decision, id: uuid(9), meetingId: null } },
    });
    openConsole(`/northfield/governance/${BOARD}`);

    expect(await heading('Trustees')).toBeTruthy();
    const meetings = await screen.findByRole('table', { name: 'Meetings of this group' });
    expect(within(meetings).getByRole('row', { name: /Winter meeting/ }).textContent).toContain(
      '1 December 2026',
    );
    expect(screen.getByText(/6 for, 1 against, 0 abstained/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Record a decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a decision' });
    await user.type(within(dialog).getByLabelText('What was decided'), 'Change of bank');
    await user.type(within(dialog).getByLabelText('Outcome'), 'Carried');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(await within(dialog).findAllByText('Enter the date of the decision.')).not.toHaveLength(
      0,
    );
    await user.type(within(dialog).getByLabelText('Date'), '2026-12-03');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createDecision)?.body).toEqual({
      boardId: BOARD,
      meetingId: null,
      title: 'Change of bank',
      text: '',
      outcome: 'Carried',
      decidedOn: '2026-12-03',
      votes: null,
      namedVotes: [],
      subjectIds: [],
      conflictsConfirmed: false,
    });
  });

  it('corrects only the outcome and date of what the group was asked (#1085)', async () => {
    const user = userEvent.setup();
    const asked = {
      ...decision,
      meetingId: null,
      proposed: true,
      namedVotes: [
        { personId: PERSON, personName: 'Mary Somerville', choice: 'for', declaredInterest: false },
      ],
    };
    const change = `PUT /console/board-decisions/${decision.id}`;
    const sent = stubApi({
      ...session(),
      ...boardReads(),
      [api.decisions]: ok({ decisions: [asked] }),
      [change]: ok(asked),
    });
    openConsole(`/northfield/governance/${BOARD}`);

    await user.click(await screen.findByRole('button', { name: /^Correct/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Correct this decision' });
    expect(within(dialog).getByText(/The group was asked this in the portal/)).toBeTruthy();
    expect(within(dialog).queryByLabelText('What was decided')).toBeNull();
    expect(within(dialog).queryByRole('group', { name: 'How each member voted' })).toBeNull();
    const outcome = within(dialog).getByLabelText('Outcome');
    await user.clear(outcome);
    await user.type(outcome, 'Deferred');
    await user.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === change)?.body).toMatchObject({
        title: decision.title,
        outcome: 'Deferred',
        namedVotes: [{ personId: PERSON, choice: 'for' }],
      });
    });
  });
});

describe("a board's members", () => {
  it('tells an administrator who cannot read the shared record what to do about it', async () => {
    const user = userEvent.setup();
    stubApi({ ...session(), ...boardReads() });
    openConsole(`/northfield/governance/${BOARD}`);
    await user.click(await screen.findByRole('button', { name: 'Add a member' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Add a member' }));
    expect(dialog.queryByRole('combobox', { name: 'Person' })).toBeNull();
    expect(dialog.getByText(/you need a role that can view them/)).toBeTruthy();
    expect(dialog.getByRole('link', { name: 'Team' })).toBeTruthy();
  });

  it('adds a person found by search, in a role in the organisation’s own words', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(FINDS_PEOPLE),
      ...boardReads(),
      [api.search]: ok(found),
      [api.addMember]: { status: 201, body: seat },
    });
    openConsole(`/northfield/governance/${BOARD}`);

    expect(await screen.findByText('No members yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add a member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a member' });
    await user.click(within(dialog).getByRole('button', { name: 'Add member' }));
    expect(
      await within(dialog).findAllByText('Choose a person from the search results.'),
    ).not.toHaveLength(0);

    await user.type(within(dialog).getByRole('combobox', { name: /Person/ }), 'Somerville');
    await user.click(await screen.findByRole('option', { name: /Mary Somerville/ }));
    await user.clear(within(dialog).getByLabelText('Role on this group'));
    await user.type(within(dialog).getByLabelText('Role on this group'), 'Convenor');
    await user.type(within(dialog).getByLabelText(/From/), '2026-01-01');
    await user.type(within(dialog).getByLabelText(/Term of office ends/), '2029-12-31');
    await user.click(within(dialog).getByRole('button', { name: 'Add member' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.addMember)?.body).toEqual({
      personId: PERSON,
      role: 'Convenor',
      startedOn: '2026-01-01',
      endedOn: null,
      termEndsOn: '2029-12-31',
    });
    expect(sent.find(({ key }) => key === api.search)?.body).toEqual({
      term: 'Somerville',
      modules: ['party'],
    });
  });

  it('names each vote from the members, and leaves the counts to the names', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(['programme_manager']),
      ...boardReads(),
      [api.members]: ok({ members: [seat, otherSeat] }),
      [api.createDecision]: { status: 201, body: { ...decision, id: uuid(9) } },
    });
    openConsole(`/northfield/governance/${BOARD}`);

    const members = await screen.findByRole('table', { name: 'Members of this group' });
    expect(within(members).getByRole('row', { name: /Mary Somerville/ }).textContent).toContain(
      'From 1 January 2026',
    );
    expect(within(members).getByRole('row', { name: /Name not on record/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a member' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Record a decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a decision' });
    await user.type(within(dialog).getByLabelText('What was decided'), 'Award to the lunch club');
    await user.type(within(dialog).getByLabelText('Outcome'), 'Approved');
    await user.type(within(dialog).getByLabelText('Date'), '2026-12-03');
    expect(within(dialog).getByLabelText(/^For/)).toBeTruthy();
    await user.selectOptions(within(dialog).getByLabelText('Mary Somerville'), 'recused');
    await user.selectOptions(within(dialog).getByLabelText('Name not on record'), 'for');
    expect(within(dialog).queryByLabelText(/^For/)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createDecision)?.body).toMatchObject({
      votes: null,
      namedVotes: [
        { personId: PERSON, choice: 'recused' },
        { personId: OTHER, choice: 'for' },
      ],
    });
  });

  it('shows who voted which way on a decision', async () => {
    stubApi({
      ...session(['analyst']),
      ...boardReads(),
      [api.decisions]: ok({
        decisions: [
          {
            ...decision,
            votes: { for: 1, against: 0, abstained: 0 },
            namedVotes: [
              {
                personId: OTHER,
                personName: 'Grace Hopper',
                choice: 'for',
                declaredInterest: false,
              },
              {
                personId: PERSON,
                personName: 'Mary Somerville',
                choice: 'recused',
                declaredInterest: false,
              },
            ],
          },
        ],
      }),
    });
    openConsole(`/northfield/governance/${BOARD}`);

    expect(await screen.findByText('For: Grace Hopper')).toBeTruthy();
    expect(screen.getByText('Took no part: Mary Somerville')).toBeTruthy();
  });
});

describe('the register of interests', () => {
  it('is shown to those who may read it, with a link from the boards list', async () => {
    stubApi({
      ...session(['programme_manager']),
      [api.boards]: ok({ boards: [] }),
      [api.interests]: ok({
        interests: [interest, { ...interest, id: uuid(25), endedOn: '2026-11-30' }],
      }),
    });
    openConsole('/northfield/governance');

    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Register of interests' }));
    expect(await heading('Register of interests')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Declared interests' });
    const rows = within(table).getAllByRole('row', { name: /Mary Somerville/ });
    expect(rows[0]?.textContent).toContain('Still holds');
    expect(rows[1]?.textContent).toContain('30 November 2026');
    expect(screen.queryByRole('button', { name: 'Record an interest' })).toBeNull();
  });

  it('is kept from a member without the permission, who sees no link to it', async () => {
    stubApi({ ...session(['analyst']), [api.boards]: ok({ boards: [] }) });
    openConsole('/northfield/governance/interests');

    expect(await screen.findByText('You cannot see the register of interests')).toBeTruthy();
    openConsole('/northfield/governance');
    expect(await screen.findByText('No boards or groups yet')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Register of interests' })).toBeNull();
  });

  it('records an interest for a person found by search', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(FINDS_PEOPLE),
      [api.interests]: ok({ interests: [] }),
      [api.search]: ok(found),
      [api.createInterest]: { status: 201, body: interest },
    });
    openConsole('/northfield/governance/interests');

    expect(await screen.findByText('No interests declared yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Record an interest' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record an interest' });
    await user.type(within(dialog).getByRole('combobox', { name: /Person/ }), 'Somerville');
    await user.click(await screen.findByRole('option', { name: /Mary Somerville/ }));
    await user.type(within(dialog).getByLabelText('Kind of interest'), 'Kinship');
    await user.type(
      within(dialog).getByLabelText('What the interest is'),
      'Sister of an applicant.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Record interest' }));
    expect(
      await within(dialog).findAllByText('Enter the date the interest was declared.'),
    ).not.toHaveLength(0);
    await user.type(within(dialog).getByLabelText('Declared on'), '2026-12-01');
    await user.click(within(dialog).getByRole('button', { name: 'Record interest' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createInterest)?.body).toEqual({
      personId: PERSON,
      organisationId: null,
      nature: 'Kinship',
      summary: 'Sister of an applicant.',
      declaredOn: '2026-12-01',
      endedOn: null,
    });
  });
});

describe('a meeting', () => {
  const reads = (change: object = {}) => ({
    [api.meeting]: ok({ ...meeting, ...change }),
    [api.board]: ok(board),
    [api.members]: ok({ members: [] }),
    [api.decisions]: ok({ decisions: [decision] }),
  });

  it('saves minutes for a planned meeting and marks it as held', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(['programme_manager']),
      ...reads(),
      [api.saveMeeting]: ok({ ...meeting, status: 'held', minutes: 'All awards approved.' }),
    });
    openConsole(`/northfield/governance/meetings/${MEETING}`);

    expect(await heading('Winter meeting')).toBeTruthy();
    // An agenda item breaks inside a long unbroken word, so a phone does not scroll sideways.
    expect(screen.getByText('Awards over the limit').closest('li')?.className).toContain(
      'wrap-anywhere',
    );
    await user.click(screen.getByRole('button', { name: 'Write the minutes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Minutes' });
    await user.type(within(dialog).getByLabelText('Minutes'), 'All awards approved.');
    await user.click(within(dialog).getByRole('button', { name: 'Save minutes' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // The dialog has gone, so what it did is read out.
    expect(await screen.findByText('Minutes saved. The meeting is marked as held.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.saveMeeting)?.body).toEqual({
      title: 'Winter meeting',
      heldOn: '2026-12-01',
      location: 'Room 1',
      agenda: [{ title: 'Awards over the limit', notes: '' }],
      status: 'held',
      minutes: 'All awards approved.',
    });
  });

  it('shows what the minutes say now when somebody changed them, and approves nothing', async () => {
    const user = userEvent.setup();
    let minutes = 'All awards approved.';
    stubApi({
      ...session(['programme_manager']),
      ...reads(),
      [api.meeting]: () => ok({ ...meeting, status: 'held', minutes }),
      [api.approveMinutes]: () => {
        minutes = 'No award was approved.';
        return stale;
      },
    });
    openConsole(`/northfield/governance/meetings/${MEETING}`);

    await user.click(await screen.findByRole('button', { name: 'Approve the minutes' }));
    await user.click(await screen.findByRole('button', { name: 'Approve minutes' }));

    expect(await screen.findByText(/its minutes are not approved/)).toBeTruthy();
    expect(screen.getByText('No award was approved.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('takes no changes once its minutes are approved', async () => {
    stubApi({
      ...session(),
      ...reads({ status: 'held', minutes: 'All awards approved.', minutesApprovedAt: stamp }),
    });
    openConsole(`/northfield/governance/meetings/${MEETING}`);

    expect(await screen.findByText('The minutes are approved')).toBeTruthy();
    expect(screen.getByText('Award to the lunch club')).toBeTruthy();
    for (const name of [/Change/, /Approve/, /Record a decision/, /Correct/, /Remove/]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});

describe('delegated authority', () => {
  it('lists the rules and says what happens without one', async () => {
    stubApi({
      ...session(['analyst']),
      [api.rules]: ok({ rules: [rule] }),
    });
    openConsole('/northfield/governance/delegations');

    expect(await heading('Delegated authority')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Delegation rules' });
    const row = within(table).getByRole('row', { name: /Approve a grant award/ }).textContent;
    expect(row).toContain('Up to £10,000');
    expect(row).toContain('Programme manager');
    expect(row).toContain('1 approver');
    expect(screen.getByText('With no rule, an approval takes 2 people')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add a rule' })).toBeNull();
    // Awards have a rule and changes to them have none (#1074).
    expect(screen.getByText('Changes to an award have no rule')).toBeTruthy();
  });

  it('adds a rule held by a team, with its ceiling in pounds sent as pence', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.rules]: ok({ rules: [] }),
      [api.holders]: ok(holders),
      [api.createRule]: { status: 201, body: rule },
    });
    openConsole('/northfield/governance/delegations');

    await user.click(await screen.findByRole('button', { name: 'Add a rule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a rule' });
    await user.type(within(dialog).getByLabelText('What is approved'), 'Pay a supplier');
    await user.selectOptions(within(dialog).getByLabelText('Applies to'), 'payment');
    await user.type(within(dialog).getByLabelText(/Up to/), '25,000');
    await user.selectOptions(within(dialog).getByLabelText('Held by'), 'team');
    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    expect(await within(dialog).findAllByText('Choose who holds this authority.')).not.toHaveLength(
      0,
    );
    await user.selectOptions(
      within(dialog).getByLabelText('Which one'),
      holders.teams[0]?.id ?? '',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Add rule' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.createRule)?.body).toEqual({
      duty: 'Pay a supplier',
      action: 'payment',
      ceilingMinor: 2_500_000,
      approvers: 2,
      holderKind: 'team',
      holder: holders.teams[0]?.id,
      note: '',
      endsOn: null,
    });
  });

  it('says when the role chosen cannot approve what the rule is for', async () => {
    const user = userEvent.setup();
    stubApi({ ...session(), [api.rules]: ok({ rules: [] }), [api.holders]: ok(holders) });
    openConsole('/northfield/governance/delegations');

    await user.click(await screen.findByRole('button', { name: 'Add a rule' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a rule' });
    const warning = () =>
      within(dialog).queryByText('Administrator cannot approve this on its own');
    await user.selectOptions(within(dialog).getByLabelText('Which one'), 'tenant_admin');
    expect(warning()).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText('Applies to'), 'award');
    expect(warning()).not.toBeNull();
    await user.selectOptions(within(dialog).getByLabelText('Which one'), 'programme_manager');
    expect(warning()).toBeNull();
    expect(within(dialog).queryByText(/cannot approve this on its own/)).toBeNull();
  });

  it('shows when each rule holds until, and sends the day it ends', async () => {
    const user = userEvent.setup();
    const ending = {
      ...rule,
      id: uuid(7),
      duty: 'Pay a supplier',
      endsOn: '2027-01-14',
      daysLeft: 42,
    };
    const ended = {
      ...rule,
      id: uuid(8),
      duty: 'Sign a lease',
      endsOn: '2026-11-30',
      daysLeft: -3,
    };
    const sent = stubApi({
      ...session(),
      [api.rules]: ok({ rules: [rule, ending, ended] }),
      [api.holders]: ok(holders),
      [`PUT /console/delegation-rules/${rule.id}`]: ok({ ...rule, endsOn: '2027-03-31' }),
    });
    openConsole('/northfield/governance/delegations');

    const table = await screen.findByRole('table', { name: 'Delegation rules' });
    expect(within(table).getByRole('row', { name: /Pay a supplier/ }).textContent).toContain(
      '14 January 2027Ends in 42 days',
    );
    expect(within(table).getByRole('row', { name: /Sign a lease/ }).textContent).toContain(
      '30 November 2026Ended',
    );

    await user.click(within(table).getByRole('button', { name: 'Change Approve a grant award' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change this rule' });
    await user.type(within(dialog).getByLabelText(/Holds until/), '2027-03-31');
    await user.click(within(dialog).getByRole('button', { name: 'Save rule' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(
      sent.find(({ key }) => key === `PUT /console/delegation-rules/${rule.id}`)?.body,
    ).toMatchObject({ endsOn: '2027-03-31' });
  });
});

describe('governance across every group', () => {
  it('warns of terms of office ending on the landing page, with a way to the decision register', async () => {
    stubApi({
      ...session(),
      [api.boards]: ok({ boards: [board] }),
      'GET /console/terms-ending': ok({
        seats: [
          { ...seat, boardName: 'Trustees', termEndsOn: '2026-11-30', daysLeft: -3 },
          {
            ...otherSeat,
            personName: 'Ada Byron',
            boardName: 'Trustees',
            termEndsOn: '2027-01-30',
            daysLeft: 58,
          },
        ],
      }),
    });
    openConsole('/northfield/governance');

    const table = await screen.findByRole('table', {
      name: 'Terms of office ending within 90 days',
    });
    expect(within(table).getByRole('row', { name: /Mary Somerville/ }).textContent).toContain(
      'Ended 3 days ago',
    );
    expect(within(table).getByRole('row', { name: /Ada Byron/ }).textContent).toContain(
      'In 58 days',
    );
    expect(screen.getByText(/1 term has ended without the seat being closed/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Decision register' }).getAttribute('href')).toBe(
      '/northfield/governance/decisions',
    );
  });

  it("leads the landing page with the next meeting, the meetings to finish and this year's decisions (#243)", async () => {
    stubApi({
      ...session(),
      [api.boards]: ok({ boards: [board] }),
      'GET /console/governance-overview': ok({
        today: '2026-12-03',
        upcoming: [
          {
            id: uuid(40),
            boardId: BOARD,
            boardName: 'Trustees',
            title: 'Winter board meeting',
            heldOn: '2026-12-10',
            status: 'planned',
            decisionCount: 0,
          },
        ],
        unfinished: [
          {
            id: MEETING,
            boardId: BOARD,
            boardName: 'Trustees',
            title: 'Autumn board meeting',
            heldOn: '2026-11-20',
            status: 'held',
            decisionCount: 3,
          },
          {
            id: uuid(41),
            boardId: BOARD,
            boardName: 'Trustees',
            title: 'Grants panel catch-up',
            heldOn: '2026-11-02',
            status: 'planned',
            decisionCount: 0,
          },
        ],
        unfinishedCount: 4,
        proposals: [],
        meetingsThisYear: 5,
        decisionsThisYear: 21,
        delegationsEnding: [
          { ...rule, duty: 'Sign a lease', action: null, endsOn: '2026-12-01', daysLeft: -2 },
          { ...rule, id: uuid(7), endsOn: '2027-01-14', daysLeft: 42 },
        ],
      }),
    });
    openConsole('/northfield/governance');

    const glance = await screen.findByRole('group', { name: 'Governance at a glance' });
    expect(glance.textContent).toContain('Next meeting10 December 2026Trustees');
    expect(glance.textContent).toContain('Meetings to finish4');
    expect(glance.textContent).toContain('Decisions this year21At 5 meetings since 1 January');

    const unfinished = screen.getByRole('table', { name: 'Meetings to finish, oldest first' });
    expect(
      within(unfinished).getByRole('row', { name: /Autumn board meeting/ }).textContent,
    ).toContain('Approve the minutes');
    expect(
      within(unfinished).getByRole('row', { name: /Grants panel catch-up/ }).textContent,
    ).toContain('Mark as held or cancelled');
    expect(screen.getByText(/These are the oldest 2; 2 more wait after them/)).toBeTruthy();
    expect(
      within(unfinished).getByRole('link', { name: 'Autumn board meeting' }).getAttribute('href'),
    ).toBe(`/northfield/governance/meetings/${MEETING}`);

    const next = screen.getByRole('table', { name: 'Next meetings, soonest first' });
    expect(within(next).getByRole('row', { name: /Winter board meeting/ }).textContent).toContain(
      'In 7 days',
    );

    const ending = screen.getByRole('table', {
      name: 'Delegated authority ending within 90 days, soonest first',
    });
    expect(within(ending).getByRole('row', { name: /Sign a lease/ }).textContent).toContain(
      'Ended 2 days ago',
    );
    expect(
      within(ending).getByRole('row', { name: /Approve a grant award/ }).textContent,
    ).toContain('In 42 days');
    expect(screen.getByText(/1 rule has ended and no longer counts/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Boards and groups' })).toBeTruthy();
  });

  it('lists every decision of every group, searchable, with counts at the top', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      'GET /console/decision-register': ok({
        decisions: [
          {
            id: decision.id,
            boardId: BOARD,
            boardName: 'Trustees',
            meetingId: MEETING,
            title: 'Award to the lunch club',
            outcome: 'Approved',
            decidedOn: '2026-12-01',
            votes: { for: 6, against: 1, abstained: 0 },
            subjects: [{ id: uuid(30), name: 'Larkspur Lunch Club' }],
          },
          {
            id: uuid(31),
            boardId: PANEL,
            boardName: 'Grants panel',
            meetingId: null,
            title: 'Pause the youth round',
            outcome: 'Deferred',
            decidedOn: '2025-06-10',
            votes: null,
            subjects: [],
          },
        ],
        truncated: false,
      }),
    });
    openConsole('/northfield/governance/decisions');

    expect(await heading('Decision register')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Every decision of every group' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByRole('group', { name: 'Decisions on record' }).textContent).toContain(
      'Decisions2',
    );
    expect(
      within(table).getByRole('link', { name: 'Award to the lunch club' }).getAttribute('href'),
    ).toBe(`/northfield/governance/meetings/${MEETING}`);
    await user.type(screen.getByRole('searchbox', { name: /Title, outcome/ }), 'larkspur{Enter}');
    await waitFor(() => {
      expect(
        within(screen.getByRole('table', { name: 'Every decision of every group' })).getAllByRole(
          'row',
        ),
      ).toHaveLength(2);
    });
  });

  it('records who came to a meeting, counted against the quorum', async () => {
    const user = userEvent.setup();
    const people = [
      { personId: PERSON, personName: 'Mary Somerville', role: 'Chair', status: null },
      { personId: OTHER, personName: null, role: 'Member', status: null },
    ];
    const put = `PUT /console/board-meetings/${MEETING}/attendance`;
    let tries = 0;
    const sent = stubApi({
      ...session(),
      ...boardReads(),
      [api.meeting]: ok(meeting),
      [`GET /console/board-meetings/${MEETING}/attendance`]: ok({
        people,
        updatedAt: '2026-12-01T10:00:00.000Z',
      }),
      [put]: () => {
        tries += 1;
        return tries === 1
          ? stale
          : ok({
              people: [
                { ...people[0], status: 'present' },
                { ...people[1], status: 'apologies' },
              ],
              updatedAt: '2026-12-02T10:00:00.000Z',
            });
      },
    });
    openConsole(`/northfield/governance/meetings/${MEETING}`);

    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Attendance of Mary Somerville' }),
      'present',
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Attendance of Name not on record' }),
      'apologies',
    );
    // Somebody else saved it while this was open. What was chosen stays, and a second press saves it.
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Attendance of Mary Somerville' })).toHaveProperty(
      'value',
      'present',
    );
    await user.click(screen.getByRole('button', { name: 'Save attendance' }));

    expect(await screen.findByText('Attendance saved.')).toBeTruthy();
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader)),
    ).toEqual(['2026-12-01T10:00:00.000Z', null]);
    expect(screen.getByText('1 present of 2, 1 sent apologies, quorum of 5 not met')).toBeTruthy();
    expect(sent.find(({ key }) => key === put)?.body).toEqual({
      attendance: [
        { personId: PERSON, status: 'present' },
        { personId: OTHER, status: 'apologies' },
      ],
    });
  });
});

describe('questions about a meeting', () => {
  const question = {
    id: uuid(60),
    name: 'Mary Somerville',
    staff: false,
    text: 'Where are the reserves?',
    at: '2026-12-21T10:00:00.000Z',
  };

  it('are read and answered by staff who run it', async () => {
    const user = userEvent.setup();
    const reply = { ...question, id: uuid(61), staff: true, name: 'Ada', text: 'In note 9.' };
    const sent = stubApi({
      ...session(),
      ...boardReads(),
      [api.meeting]: ok(meeting),
      [api.comments]: ok({ comments: [question], open: true }),
      [`POST /console/board-meetings/${MEETING}/comments`]: ok({
        comments: [question, reply],
        open: true,
      }),
    });
    openConsole(`/northfield/governance/meetings/${MEETING}`);

    expect(await screen.findByText(question.text)).toBeTruthy();
    await user.type(
      screen.getByRole('textbox', { name: 'Say something to the group' }),
      reply.text,
    );
    await user.click(screen.getByRole('button', { name: 'Send to the group' }));

    expect(await screen.findByText('Staff')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({ text: reply.text });
  });

  it('are closed with the meeting', async () => {
    stubApi({
      ...session(),
      ...boardReads(),
      [api.meeting]: ok(meeting),
      [api.comments]: ok({ comments: [question], open: false }),
    });
    openConsole(`/northfield/governance/meetings/${MEETING}`);

    expect(await screen.findByText(question.text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send to the group' })).toBeNull();
  });
});
