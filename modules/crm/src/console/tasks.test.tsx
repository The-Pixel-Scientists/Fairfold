// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tasks panel on an organisation (issue 179), as every record shows it:
// open tasks with how late they are, adding one for a colleague who can see
// the record, and marking one done.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetNames } from './labels.tsx';
import { id, open, organisationRecord, session, stubFetch } from './harness.test.tsx';

const ORG = id(1);
const TASK = id(3);
const NEW = id(4);
const ada = { membershipId: id(5), name: 'Ada Morgan' };
const sam = { membershipId: id(6), name: 'Sam Patel' };
const worker = session(['platform.tasks.use']);
const reader = session([]);
const TASKS = `/console/crm/organisations/${ORG}/tasks`;

const task = (taskId: string, change: object = {}) => ({
  id: taskId,
  title: 'Ask for the latest accounts',
  detail: '',
  status: 'open',
  assignee: ada,
  dueOn: '2026-12-01',
  overdueDays: 4,
  automatic: false,
  createdBy: sam,
  createdAt: '2026-11-20T09:00:00.000Z',
  doneAt: null,
  about: null,
  ...change,
});

const api = (more: object = {}) => ({
  [`GET /console/crm/organisations/${ORG}`]: {
    status: 200,
    body: organisationRecord('Riverside Trust'),
  },
  [`GET /console/crm/parties/${ORG}/timeline`]: {
    status: 200,
    body: { items: [], nextCursor: null },
  },
  [`GET /console/organisations/${ORG}/history`]: {
    status: 200,
    body: { entries: [], nextCursor: null },
  },
  [`GET ${TASKS}`]: { status: 200, body: { tasks: [task(TASK)], assignable: [ada, sam] } },
  ...more,
});

beforeEach(() => {
  forgetNames();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const panel = async () => within(await screen.findByRole('region', { name: 'Tasks' }));

describe('tasks on an organisation', () => {
  it('lists the open tasks with who has each and how late it is', async () => {
    stubFetch(api());
    open(`/crm/organisations/${ORG}`, worker);

    const tasks = await panel();
    expect(await tasks.findByText('Ask for the latest accounts')).toBeTruthy();
    expect(tasks.getByText('4 days overdue')).toBeTruthy();
    expect(tasks.getByText(/Ada Morgan/)).toBeTruthy();
    expect(tasks.getByText('1 open, 1 late.')).toBeTruthy();
  });

  it('adds a task for a colleague, with its date, and shows it', async () => {
    const sent = stubFetch(
      api({
        [`POST ${TASKS}`]: {
          status: 200,
          body: {
            tasks: [
              task(TASK),
              task(NEW, {
                title: 'Book the site visit',
                assignee: sam,
                dueOn: '2027-01-20',
                overdueDays: -30,
              }),
            ],
            assignable: [ada, sam],
          },
        },
      }),
    );
    open(`/crm/organisations/${ORG}`, worker);

    const tasks = await panel();
    await userEvent.click(await tasks.findByRole('button', { name: 'Add a task' }));
    await userEvent.type(tasks.getByLabelText(/What needs doing/), 'Book the site visit');
    await userEvent.selectOptions(tasks.getByLabelText(/Who does it/), 'Sam Patel');
    await userEvent.type(tasks.getByLabelText('Day'), '20');
    await userEvent.type(tasks.getByLabelText('Month'), '1');
    await userEvent.type(tasks.getByLabelText('Year'), '2027');
    await userEvent.click(tasks.getByRole('button', { name: 'Add the task' }));

    expect(await tasks.findByText('Task added.')).toBeTruthy();
    expect(tasks.getByText('Book the site visit')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${TASKS}`)?.body).toEqual({
      title: 'Book the site visit',
      detail: '',
      assigneeId: sam.membershipId,
      dueOn: '2027-01-20',
    });
  });

  it('marks a task done', async () => {
    const sent = stubFetch(
      api({
        [`PUT /console/tasks/${TASK}`]: {
          status: 200,
          body: task(TASK, {
            status: 'done',
            overdueDays: null,
            doneAt: '2026-12-05T10:00:00.000Z',
          }),
        },
      }),
    );
    open(`/crm/organisations/${ORG}`, worker);

    const tasks = await panel();
    await userEvent.click(
      await tasks.findByRole('button', { name: 'Mark as done: Ask for the latest accounts' }),
    );

    expect(await tasks.findByText('Task marked as done.')).toBeTruthy();
    expect(tasks.getByText('Nothing to do on this organisation.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT /console/tasks/${TASK}`)?.body).toEqual({
      status: 'done',
    });
  });

  it('offers no changes to a member who does not use tasks', async () => {
    stubFetch(api());
    open(`/crm/organisations/${ORG}`, reader);

    const tasks = await panel();
    await tasks.findByText('Ask for the latest accounts');
    expect(tasks.queryByRole('button', { name: 'Add a task' })).toBeNull();
    expect(tasks.queryByRole('button', { name: /Mark as done/ })).toBeNull();
  });
});
