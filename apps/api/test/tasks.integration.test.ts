// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tasks on any record (issue 179) through the whole API against the test
// database, as app_api, for two tenants: adding one to an application, an
// organisation and a board meeting; whom it may be given to; My tasks and
// its ageing; changing one, and who may; the tasks a round makes for itself
// when an application enters a stage; and an audit that never holds a title.

import { randomUUID } from 'node:crypto';

import {
  tasksMessages,
  type MyTasks,
  type Task,
  type TaskList,
} from '@pixel-scientists/domain/tasks';
import type { TaskTemplates } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addGovernanceParts } from '../../../packages/db/test/governance/fixtures.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { addActor } from './approvals-support.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { switchModule } from './modules-on.ts';
import { answer, type Problem } from './programme-api.ts';
import type { Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

const TITLE = 'Synthetic task: chase the signed agreement';

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41445');
  await switchModule(t.tenantA, 'crm');
  await switchModule(t.tenantA, 'governance');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const tasksPath = (id: string) => `/console/submissions/${id}/tasks`;

const addTask = (path: string, body: object, member: Member = t.managerA, key?: string) =>
  t.send(member, 'POST', path, body, 'console', null, key);

const mine = (member: Member) => answer<MyTasks>(t.send(member, 'GET', '/console/tasks/mine'));

const change = (taskId: string, body: object, member: Member = t.managerA) =>
  t.send(member, 'PUT', `/console/tasks/${taskId}`, body);

const inDays = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const taskEvents = (action: string, entityId: string) =>
  t.eventsOf<{ actor_id: string; changes: object }>(action, entityId);

describe('a task on an application', () => {
  it('refuses a day in the wrong century in words, when it is added and when it is changed', async () => {
    const { id } = await t.submitted();
    for (const dueOn of ['1999-12-31', '0027-01-05', '2227-01-05']) {
      const added = await addTask(tasksPath(id), { title: TITLE, dueOn });
      expect(added.statusCode, dueOn).toBe(400);
      expect(added.json<Problem>().errors, dueOn).toEqual([
        { field: 'body.dueOn', message: tasksMessages.dueOn },
      ]);
    }
    const [task] = (await answer<TaskList>(addTask(tasksPath(id), { title: TITLE }))).tasks;
    const changed = await change(task?.id ?? '', { dueOn: '0027-01-05' });
    expect(changed.statusCode).toBe(400);
    expect((await answer<TaskList>(t.send(t.managerA, 'GET', tasksPath(id)))).tasks).toMatchObject([
      { dueOn: null },
    ]);
  });

  it('is added for a member who can see it, listed, and audited without its title', async () => {
    const { id } = await t.submitted();
    const list = await answer<TaskList>(
      addTask(tasksPath(id), {
        title: TITLE,
        detail: 'Synthetic detail',
        assigneeId: t.ada.membershipId,
        dueOn: inDays(3),
      }),
    );

    expect(list.tasks).toHaveLength(1);
    expect(list.tasks[0]).toMatchObject({
      title: TITLE,
      status: 'open',
      assignee: { membershipId: t.ada.membershipId, name: 'Ada Lovelace' },
      createdBy: { membershipId: t.managerA.membershipId },
      automatic: false,
      overdueDays: -3,
    });
    expect(list.assignable.map((member) => member.membershipId)).toContain(t.ada.membershipId);
    expect(list.assignable.map((member) => member.membershipId)).not.toContain(
      t.grace.membershipId,
    );

    const [event] = await taskEvents('grants.application.task_added', id);
    expect(JSON.stringify(event?.changes)).toContain(list.tasks[0]?.id);
    expect(JSON.stringify(event?.changes)).not.toContain('Synthetic');
  });

  it('is made once for one key', async () => {
    const { id } = await t.submitted();
    const key = randomUUID();
    await answer(addTask(tasksPath(id), { title: TITLE }, t.managerA, key));
    const again = await answer<TaskList>(addTask(tasksPath(id), { title: TITLE }, t.managerA, key));

    expect(again.tasks).toHaveLength(1);
  });

  it('refuses a member who cannot see applications, and a body that names more', async () => {
    const { id } = await t.submitted();
    const refused = await Promise.all([
      addTask(tasksPath(id), { title: TITLE, assigneeId: t.grace.membershipId }),
      addTask(tasksPath(id), { title: TITLE, assigneeId: t.adminA.membershipId }),
      addTask(tasksPath(id), { title: TITLE, createdBy: t.ada.membershipId }),
      addTask(tasksPath(id), { title: '  ' }),
    ]);

    expect(refused.map((response) => response.statusCode)).toEqual([400, 400, 400, 400]);
    expect((await answer<TaskList>(t.send(t.managerA, 'GET', tasksPath(id)))).tasks).toEqual([]);
  });

  it('looks missing to another tenant', async () => {
    const { id } = await t.submitted();
    const response = await addTask(tasksPath(id), { title: TITLE }, t.managerB);

    expect(response.statusCode).toBe(404);
  });
});

describe('My tasks', () => {
  it('lists the open tasks given to the caller, soonest due first, with what each is about', async () => {
    const { id } = await t.submitted();
    const late = await answer<TaskList>(
      addTask(tasksPath(id), {
        title: 'Synthetic late task',
        assigneeId: t.ada.membershipId,
        dueOn: inDays(-2),
      }),
    );
    const lateId = late.tasks[0]?.id;
    const before = await mine(t.ada);

    expect(before.tasks.find((task) => task.id === lateId)).toMatchObject({
      overdueDays: 2,
      about: { kind: 'application', path: `/submissions/${id}` },
    });
    expect(before.counts.overdue).toBeGreaterThanOrEqual(1);
    const dues = before.tasks.map((task) => task.dueOn ?? '9999-12-31');
    expect(dues).toEqual([...dues].sort());
    expect((await mine(t.managerA)).tasks.find((task) => task.id === lateId)).toBeUndefined();
  });
});

describe('changing a task', () => {
  it('lets the member it is given to finish it, which takes it off their list', async () => {
    const { id } = await t.submitted();
    const added = await answer<TaskList>(
      addTask(tasksPath(id), { title: TITLE, assigneeId: t.ada.membershipId }),
    );
    const taskId = added.tasks[0]?.id ?? '';
    const done = await answer<Task>(change(taskId, { status: 'done' }, t.ada));

    expect(done.status).toBe('done');
    expect(done.doneAt).not.toBeNull();
    expect((await mine(t.ada)).tasks.find((task) => task.id === taskId)).toBeUndefined();
    const [event] = await taskEvents('platform.task.changed', taskId);
    expect(event).toMatchObject({ actor_id: t.ada.membershipId });
    expect(JSON.stringify(event?.changes)).toContain('done');
    expect(JSON.stringify(event?.changes)).not.toContain('Synthetic');

    const reopened = await answer<Task>(change(taskId, { status: 'open' }, t.ada));
    expect(reopened.doneAt).toBeNull();
  });

  it('no longer names the record to a member who has lost sight of it', async () => {
    const { id } = await t.submitted();
    await t.rows(
      `INSERT INTO app.tenant_role (tenant_id, key, name, permissions, created_by, updated_by)
       VALUES ($1, 'custom_task_reader', 'Task reader',
               '{grants.applications.read,platform.tasks.use}', $2, $2)`,
      [t.tenantA.id, t.managerA.membershipId],
    );
    const actor = await addActor(t.tenantA, ['custom_task_reader']);
    const reader: Member = { ...actor, membershipId: actor.id, app: 'console' };
    const added = await answer<TaskList>(
      addTask(tasksPath(id), { title: TITLE, assigneeId: reader.membershipId }),
    );
    const taskId = added.tasks[0]?.id ?? '';
    expect((await answer<Task>(change(taskId, { dueOn: inDays(2) }, reader))).about).toMatchObject({
      path: `/submissions/${id}`,
    });

    await t.rows(
      `UPDATE app.tenant_role SET permissions = '{platform.tasks.use}'
        WHERE tenant_id = $1 AND key = 'custom_task_reader'`,
      [t.tenantA.id],
    );
    const done = await answer<Task>(change(taskId, { status: 'done' }, reader));
    expect(done).toMatchObject({ status: 'done', about: null });
  });

  it('refuses a change that changes nothing or gives it to someone who cannot see it', async () => {
    const { id } = await t.submitted();
    const added = await answer<TaskList>(addTask(tasksPath(id), { title: TITLE }));
    const taskId = added.tasks[0]?.id ?? '';
    const refused = await Promise.all([
      change(taskId, {}),
      change(taskId, { assigneeId: t.grace.membershipId }),
    ]);

    expect(refused.map((response) => response.statusCode)).toEqual([400, 400]);
  });

  it('looks missing to another tenant', async () => {
    const { id } = await t.submitted();
    const added = await answer<TaskList>(addTask(tasksPath(id), { title: TITLE }));
    const response = await change(added.tasks[0]?.id ?? '', { status: 'done' }, t.managerB);

    expect(response.statusCode).toBe(404);
  });
});

describe('tasks on other records', () => {
  it('adds one to an organisation and to a board meeting, each listed with its record', async () => {
    const { id } = await t.submitted();
    const [application] = await t.rows<{ organisation_id: string }>(
      'SELECT organisation_id FROM grants.application WHERE id = $1',
      [id],
    );
    const organisationPath = `/console/crm/organisations/${application?.organisation_id ?? ''}/tasks`;
    const { meeting } = await asMigratorIn(t.tenantA.id, (client) =>
      addGovernanceParts(client, t.tenantA),
    );
    const meetingPath = `/console/board-meetings/${meeting}/tasks`;

    const onOrganisation = await answer<TaskList>(
      addTask(organisationPath, { title: TITLE, assigneeId: t.ada.membershipId }),
    );
    const onMeeting = await answer<TaskList>(
      addTask(meetingPath, { title: 'Synthetic board task', assigneeId: t.ada.membershipId }),
    );

    expect(onOrganisation.tasks).toHaveLength(1);
    expect(onMeeting.tasks).toHaveLength(1);
    const listed = await mine(t.ada);
    expect(
      listed.tasks.find((task) => task.id === onOrganisation.tasks[0]?.id)?.about,
    ).toMatchObject({
      kind: 'organisation',
      path: `/crm/organisations/${application?.organisation_id ?? ''}`,
    });
    expect(listed.tasks.find((task) => task.id === onMeeting.tasks[0]?.id)?.about).toMatchObject({
      kind: 'meeting',
      label: 'Synthetic quarterly meeting',
    });
    // A tool that is switched off takes its tasks out of the list until it is on again (#1161).
    await switchModule(t.tenantA, 'governance', false);
    const whileOff = (await mine(t.ada)).tasks.map((task) => task.id);
    await switchModule(t.tenantA, 'governance');
    expect(whileOff).toContain(onOrganisation.tasks[0]?.id);
    expect(whileOff).not.toContain(onMeeting.tasks[0]?.id);
    const [event] = await taskEvents('platform.task.added', onMeeting.tasks[0]?.id ?? '');
    expect(JSON.stringify(event?.changes)).toContain(meeting);
  });

  it('looks missing for a record of another tenant', async () => {
    const response = await addTask(`/console/board-meetings/${randomUUID()}/tasks`, {
      title: TITLE,
    });

    expect(response.statusCode).toBe(404);
  });
});

describe("a round's own tasks", () => {
  it('makes a task for the chosen member when an application enters the stage', async () => {
    const round = await t.reviewRound();
    const roundId = round.open.round.id;
    const set = await answer<TaskTemplates>(
      t.send(t.managerA, 'PUT', `/console/rounds/${roundId}/task-templates`, {
        templates: [
          {
            trigger: 'stage_entered',
            stageId: round.review.id,
            title: 'Synthetic check of the budget',
            dueDays: 5,
            assignTo: 'member',
            assigneeId: t.ada.membershipId,
          },
        ],
      }),
    );
    expect(set.templates).toHaveLength(1);
    expect(set.stages.map((stage) => stage.id)).toContain(round.review.id);

    const id = await t.submission(round);
    const list = await answer<TaskList>(t.send(t.managerA, 'GET', tasksPath(id)));

    expect(list.tasks).toHaveLength(1);
    expect(list.tasks[0]).toMatchObject({
      title: 'Synthetic check of the budget',
      automatic: true,
      createdBy: null,
      assignee: { membershipId: t.ada.membershipId },
      dueOn: inDays(5),
    });

    // A changed day keeps what it was (#1071).
    await answer<TaskTemplates>(
      t.send(t.managerA, 'PUT', `/console/rounds/${roundId}/task-templates`, {
        templates: set.templates.map(({ assignee, ...row }) => ({
          ...row,
          assigneeId: assignee?.membershipId ?? null,
          dueDays: 9,
        })),
      }),
    );
    const events = await t.eventsOf<{ changes: object }>(
      'grants.round.task_templates_changed',
      roundId,
    );
    expect(events.map(({ changes }) => changes)).toContainEqual({
      'grants.task_template.position': { before: 1, after: 1 },
      'grants.task_template.title': {
        before: ['Synthetic check of the budget'],
        after: ['Synthetic check of the budget'],
      },
      'grants.task_template.due_days': { before: [5], after: [9] },
    });
  });

  it('refuses a stage of another round, and a reviewer setting templates', async () => {
    const round = await t.reviewRound();
    const other = await t.reviewRound();
    const path = `/console/rounds/${round.open.round.id}/task-templates`;
    const body = (stageId: string) => ({
      templates: [
        { trigger: 'stage_entered', stageId, title: TITLE, dueDays: 1, assignTo: 'nobody' },
      ],
    });

    expect((await t.send(t.managerA, 'PUT', path, body(other.review.id))).statusCode).toBe(400);
    expect((await t.send(t.grace, 'PUT', path, body(round.review.id))).statusCode).toBe(403);
  });
});
