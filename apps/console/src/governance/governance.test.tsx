// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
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
  createdAt: stamp,
  updatedAt: stamp,
};

const holders = {
  roles: [{ id: 'programme_manager', name: 'Programme manager' }],
  teams: [{ id: uuid(7), name: 'Finance team' }],
  boards: [{ id: BOARD, name: 'Trustees' }],
};

const api = {
  boards: 'GET /console/boards',
  board: `GET /console/boards/${BOARD}`,
  meetings: `GET /console/boards/${BOARD}/meetings`,
  decisions: `GET /console/boards/${BOARD}/decisions`,
  meeting: `GET /console/board-meetings/${MEETING}`,
  saveMeeting: `PUT /console/board-meetings/${MEETING}`,
  createBoard: 'POST /console/boards',
  createDecision: 'POST /console/board-decisions',
  rules: 'GET /console/delegation-rules',
  holders: 'GET /console/delegation-holders',
  createRule: 'POST /console/delegation-rules',
};

const session = (roles: readonly string[] = ['tenant_admin']) => ({
  'GET /auth/session': ok(
    consoleSession({ modules: ['grants', 'governance'], roles: [...roles] as never }),
  ),
});

const boardReads = () => ({
  [api.boards]: ok({ boards: [panel, board] }),
  [api.board]: ok(board),
  [api.meetings]: ok({ meetings: [{ ...meetingRow, decisionCount: 1 }] }),
  [api.decisions]: ok({ decisions: [decision] }),
});

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the boards list', () => {
  it('lists each group with its own kind and what it reports to', async () => {
    stubApi({ ...session(), [api.boards]: ok({ boards: [panel, board] }) });
    openConsole('/northfield/governance');

    expect(await heading('Governance')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Boards and groups' });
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
      [`GET /console/boards/${made.id}/meetings`]: ok({ meetings: [] }),
      [`GET /console/boards/${made.id}/decisions`]: ok({ decisions: [] }),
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
    const meetings = await screen.findByRole('table', { name: 'Meetings' });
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
    });
  });
});

describe('a meeting', () => {
  const reads = (change: object = {}) => ({
    [api.meeting]: ok({ ...meeting, ...change }),
    [api.board]: ok(board),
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
    expect(screen.getByText('Awards over the limit')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Write the minutes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Minutes' });
    await user.type(within(dialog).getByLabelText('Minutes'), 'All awards approved.');
    await user.click(within(dialog).getByRole('button', { name: 'Save minutes' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === api.saveMeeting)?.body).toEqual({
      title: 'Winter meeting',
      heldOn: '2026-12-01',
      location: 'Room 1',
      agenda: [{ title: 'Awards over the limit', notes: '' }],
      status: 'held',
      minutes: 'All awards approved.',
    });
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
    });
  });
});
