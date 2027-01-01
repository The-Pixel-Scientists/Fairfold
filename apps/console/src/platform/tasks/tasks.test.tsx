// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stale, stubApi } from '../../testing/api.ts';
import { expectTitle, openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, ok, openedAts } from '../settings/testing.ts';

setUpConsoleTests();

const MINE = 'GET /console/tasks/mine';
const ada = { membershipId: '3f1e2d4c-5b6a-4987-8a1b-2c3d4e5f6a7b', name: 'Ada Morgan' };

const task = (id: string, change: object = {}) => ({
  id,
  title: 'Chase the signed agreement',
  detail: '',
  status: 'open',
  assignee: ada,
  dueOn: '2027-01-04',
  overdueDays: -3,
  automatic: false,
  createdBy: ada,
  createdAt: '2026-12-10T09:00:00.000Z',
  doneAt: null,
  about: {
    kind: 'application',
    label: 'Riverside Community Trust',
    path: '/submissions/7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  },
  ...change,
});

const LATE = '0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const SOON = '1d2e3f4a-5b6c-4d7e-8f9a-0b1c2d3e4f5a';

const mine = () =>
  ok({
    tasks: [
      task(LATE, { title: 'Send the panel papers', dueOn: '2026-12-30', overdueDays: 2 }),
      task(SOON, {
        about: { kind: 'meeting', label: 'December board', path: '/governance/meetings/x' },
      }),
    ],
    counts: { open: 2, overdue: 1, dueThisWeek: 1, noDate: 0 },
  });

describe('My tasks', () => {
  it('shows the open tasks with the late ones counted, and what each is on', async () => {
    stubApi({ [SESSION]: ok(consoleSession()), [MINE]: mine() });
    openConsole('/northfield/tasks');

    await screen.findByRole('heading', { level: 1, name: 'My tasks' });
    const figures = await screen.findByRole('group', { name: 'Your open tasks' });
    expect(within(figures).getByText('Late').nextSibling?.textContent).toBe('1');
    const late = screen.getByRole('row', { name: /Send the panel papers/ });
    expect(within(late).getByText('2 days overdue')).toBeTruthy();
    expect(within(late).getByRole('link', { name: 'Riverside Community Trust' })).toBeTruthy();
    const board = screen.getByRole('row', { name: /Chase the signed agreement/ });
    expect(within(board).getByText('Board meeting')).toBeTruthy();
    expect(within(board).getByText('Due in 3 days')).toBeTruthy();
    await expectTitle('My tasks – Fairfold console');
  });

  it('marks a task done, which takes it off the list', async () => {
    const sent = stubApi({
      [SESSION]: ok(consoleSession()),
      [MINE]: mine(),
      [`PUT /console/tasks/${LATE}`]: ok(task(LATE, { status: 'done', overdueDays: null })),
    });
    openConsole('/northfield/tasks');

    const row = await screen.findByRole('row', { name: /Send the panel papers/ });
    await userEvent.click(
      within(row).getByRole('button', { name: 'Mark as done: Send the panel papers' }),
    );

    await screen.findByText('Task marked as done. It no longer shows here.');
    expect(sent.find(({ key }) => key === `PUT /console/tasks/${LATE}`)?.body).toEqual({
      status: 'done',
    });
    await waitFor(() => {
      expect(screen.queryByRole('row', { name: /Send the panel papers/ })).toBeNull();
    });
  });

  it('shows a task as a colleague has left it since, before it can be marked done', async () => {
    const at = (title: string, updatedAt: string) =>
      ok({
        tasks: [task(LATE, { title, updatedAt })],
        counts: { open: 1, overdue: 0, dueThisWeek: 1, noDate: 0 },
      });
    const [read, changed] = ['2027-01-04T09:00:00.000Z', '2027-01-04T09:05:00.000Z'];
    let reads = 0;
    let saves = 0;
    stubApi({
      [SESSION]: ok(consoleSession()),
      [MINE]: () =>
        reads++ === 0
          ? at('Send the panel papers', read)
          : at('Send the panel papers by post', changed),
      [`PUT /console/tasks/${LATE}`]: () =>
        saves++ === 0 ? stale : ok(task(LATE, { status: 'done', overdueDays: null })),
    });
    openConsole('/northfield/tasks');

    await userEvent.click(
      await screen.findByRole('button', { name: 'Mark as done: Send the panel papers' }),
    );
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Mark as done: Send the panel papers by post' }),
    );
    await screen.findByText('Task marked as done. It no longer shows here.');
    expect(openedAts('PUT')).toEqual([read, changed]);
  });

  it('says there is nothing to do when nothing is given to the member', async () => {
    stubApi({
      [SESSION]: ok(consoleSession()),
      [MINE]: ok({ tasks: [], counts: { open: 0, overdue: 0, dueThisWeek: 0, noDate: 0 } }),
    });
    openConsole('/northfield/tasks');

    expect(await screen.findByText('Nothing to do')).toBeTruthy();
  });

  it('is not there for a member who does not use tasks', async () => {
    stubApi({ [SESSION]: ok(consoleSession({ roles: ['reviewer'] })) });
    openConsole('/northfield/tasks');

    expect(await screen.findByRole('heading', { level: 1, name: /not found/i })).toBeTruthy();
  });
});
