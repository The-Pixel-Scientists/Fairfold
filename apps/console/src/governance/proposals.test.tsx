// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Something a group is asked to decide between its meetings (ADR 0091), as
// the staff who run the group see it.

import type { Proposal } from '@pixel-scientists/governance/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOARD = uuid(1);
const PROPOSAL = uuid(2);
const stamp = '2026-12-01T09:00:00.000Z';
const [MARY, NOOR, EMMELINE] = [uuid(3), uuid(4), uuid(5)];

const person = (personId: string, name: string, change: Partial<Proposal['people'][number]>) => ({
  personId,
  name,
  choice: null,
  answeredAt: null,
  declaredInterest: false,
  hasAccess: true,
  sits: true,
  ...change,
});

const proposal: Proposal = {
  id: PROPOSAL,
  title: 'Renew the lease on the hall',
  closesOn: '2026-12-10',
  status: 'open',
  answered: 1,
  asked: 3,
  decision: null,
  today: '2026-12-03',
  board: { id: BOARD, name: 'Trustees', quorum: 2, conflictRule: 'warn', archived: false },
  text: 'Three more years at the same rent.',
  reading: 'as-first-put',
  subjects: [{ id: uuid(6), name: 'Harbour Trust' }],
  remindedOn: null,
  people: [
    person(MARY, 'Mary Seacole', { choice: 'for', answeredAt: stamp }),
    person(NOOR, 'Noor Khan', { declaredInterest: true }),
    person(EMMELINE, 'Emmeline Pankhurst', { hasAccess: false }),
  ],
  comments: [
    {
      id: uuid(7),
      name: 'Mary Seacole',
      staff: false,
      text: 'Is there a break clause?',
      at: stamp,
    },
  ],
  createdAt: stamp,
  updatedAt: stamp,
};

const board = {
  id: BOARD,
  name: 'Trustees',
  kind: 'Board',
  parentId: null,
  description: '',
  quorum: 2,
  conflictRule: 'warn',
  archivedAt: null,
  createdAt: stamp,
  updatedAt: stamp,
};

const session = (roles: readonly string[] = ['tenant_admin']) => ({
  'GET /auth/session': ok(
    consoleSession({ modules: ['grants', 'governance'], roles: [...roles] as never }),
  ),
});
const address = `/console/board-proposals/${PROPOSAL}`;
const page = `/northfield/governance/proposals/${PROPOSAL}`;
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('asking a group to decide', () => {
  it('starts from the group, and opens what was asked', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      'GET /console/boards': ok({ boards: [board] }),
      [`GET /console/boards/${BOARD}`]: ok(board),
      [`GET /console/boards/${BOARD}/members`]: ok({ members: [] }),
      [`GET /console/boards/${BOARD}/meetings`]: ok({ meetings: [] }),
      [`GET /console/boards/${BOARD}/decisions`]: ok({ decisions: [] }),
      [`GET /console/boards/${BOARD}/attendance`]: ok({ since: '2025-12-01', held: 0, people: [] }),
      [`GET /console/boards/${BOARD}/proposals`]: ok({
        today: '2026-12-03',
        proposals: [
          { ...proposal, id: uuid(8), title: 'Renew the insurance', closesOn: '2026-12-01' },
        ],
      }),
      'POST /console/board-proposals': { status: 201, body: proposal },
      [`GET ${address}`]: ok(proposal),
    });
    openConsole(`/northfield/governance/${BOARD}`);

    const row = await screen.findByRole('row', { name: /Renew the insurance/ });
    expect(row.textContent).toContain('Record the outcome');
    expect(row.textContent).toContain('1 of 3');

    await user.click(screen.getByRole('button', { name: 'Ask the group to decide' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Ask the group to decide' }));
    await user.click(dialog.getByRole('button', { name: 'Ask the group' }));
    expect(await dialog.findAllByText('Enter the day to answer by.')).not.toHaveLength(0);
    await user.type(dialog.getByLabelText('What they are asked to decide'), proposal.title);
    await user.type(dialog.getByLabelText('What they need to know'), proposal.text);
    await user.type(dialog.getByLabelText('Answer by'), '2026-12-10');
    await user.click(dialog.getByRole('button', { name: 'Ask the group' }));

    expect(await heading(proposal.title)).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /console/board-proposals')?.body).toEqual({
      boardId: BOARD,
      title: proposal.title,
      text: proposal.text,
      closesOn: '2026-12-10',
      subjectIds: [],
    });
  });
});

describe('something a group is asked to decide', () => {
  it('shows who answered, who cannot, and reminds the rest once a day', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [`GET ${address}`]: ok(proposal),
      [`POST ${address}/reminders`]: ok({ ...proposal, remindedOn: '2026-12-03' }),
    });
    openConsole(page);

    const table = await screen.findByRole('table', { name: 'Members and how they answered' });
    expect(within(table).getByRole('row', { name: /Mary Seacole/ }).textContent).toContain('For');
    expect(within(table).getByRole('row', { name: /Noor Khan/ }).textContent).toContain(
      'Not yetDeclared an interest',
    );
    expect(screen.getByText('Emmeline Pankhurst cannot answer in the portal')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Invite them' }).getAttribute('href')).toBe(
      '/northfield/governance/trustees',
    );
    expect(screen.getByText(/The group's quorum is 2\./)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remind the 1 member still to answer' }));
    expect(await screen.findByText('Reminded today.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remind/ })).toBeNull();
  });

  it('keeps the wording once somebody has answered, and moves the day', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${address}`]: ok(proposal),
      [`PUT ${address}`]: ok({ ...proposal, closesOn: '2026-12-12' }),
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Change the closing day' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Change the closing day' }));
    expect(dialog.queryByLabelText('What they need to know')).toBeNull();
    await user.clear(dialog.getByLabelText('Answer by'));
    await user.type(dialog.getByLabelText('Answer by'), '2026-12-12');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Answers by 12 December 2026')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({
      title: proposal.title,
      text: proposal.text,
      closesOn: '2026-12-12',
      subjectIds: [uuid(6)],
    });
  });

  it('answers a question where the whole group can read it', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${address}`]: ok(proposal),
      [`POST ${address}/comments`]: ok({
        ...proposal,
        comments: [
          ...proposal.comments,
          { id: uuid(9), name: 'Tomos Bevan', staff: true, text: 'Yes, after a year.', at: stamp },
        ],
      }),
    });
    openConsole(page);

    expect(await screen.findByText('Is there a break clause?')).toBeTruthy();
    await user.type(screen.getByLabelText('Say something to the group'), 'Yes, after a year.');
    await user.click(screen.getByRole('button', { name: 'Send to the group' }));
    expect(await screen.findByText('Tomos Bevan')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({ text: 'Yes, after a year.' });
  });

  it('records the outcome with a vote given another way, and the confirmation it takes', async () => {
    const user = userEvent.setup();
    const decided: Proposal = {
      ...proposal,
      status: 'decided',
      decision: { id: uuid(10), outcome: 'Approved', decidedOn: '2026-12-03' },
    };
    const sent = stubApi({
      ...session(),
      [`GET ${address}`]: ok(proposal),
      [`POST ${address}/decision`]: ok(decided),
    });
    openConsole(page);

    await user.click(await screen.findByRole('button', { name: 'Record the outcome' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Record the outcome' }));
    await user.type(dialog.getByLabelText('Outcome'), 'Approved');
    await user.selectOptions(dialog.getByLabelText('Emmeline Pankhurst'), 'for');
    expect(dialog.queryByRole('checkbox')).toBeNull();
    await user.selectOptions(dialog.getByLabelText('Noor Khan'), 'against');
    await user.click(dialog.getByRole('checkbox', { name: /declared interest/ }));
    await user.click(dialog.getByRole('button', { name: 'Record outcome' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByText('Approved on 3 December 2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
    expect(sent.at(-1)?.body).toEqual({
      outcome: 'Approved',
      decidedOn: '2026-12-03',
      otherVotes: expect.arrayContaining([
        { personId: EMMELINE, choice: 'for' },
        { personId: NOOR, choice: 'against' },
      ]) as unknown,
      conflictsConfirmed: true,
      reading: 'as-first-put',
    });
  });

  it('gives a reader the answers without the controls', async () => {
    stubApi({ ...session(['analyst']), [`GET ${address}`]: ok(proposal) });
    openConsole(page);

    expect(await heading(proposal.title)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record the outcome' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remind/ })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Invite them' })).toBeNull();
  });
});
