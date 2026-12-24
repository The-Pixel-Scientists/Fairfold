// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.task, its join tables and grants.task_template (migration 0305,
// issue 179): denied across tenants; a task keeps who made it and when, and
// the database sets when it was finished; no app role deletes a task or its
// link; a link names one record, once; a template made on entering a stage
// names one, and a template for a chosen member names them.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addApplication } from '../grants/application-fixtures.ts';
import { addRound, addStage } from '../grants/fixtures.ts';
import { addPayee, addRequest, addStaff } from '../finance/fixtures.ts';
import { addOwed } from '../finance/owed-fixtures.ts';
import { addProject } from '../dca/fixtures.ts';
import { addAsk } from '../fundraising/fixtures.ts';
import { addFund } from '../funds/fixtures.ts';
import { addGovernanceParts, incidentRow, riskRow } from '../governance/fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

let tenant: TestTenant;
let member: string;
let round: string;
let stage: string;

const taskRow = (on: TestTenant, by: string, change: Row = {}): Row => ({
  tenant_id: on.id,
  title: 'Chase the signed agreement',
  detail: 'Synthetic detail',
  created_by: by,
  updated_by: by,
  ...change,
});

const addTask = (client: pg.ClientBase, on: TestTenant) =>
  addMember(client, on, ['programme_manager']).then((by) =>
    insertRow(client, 'app.task', taskRow(on, by)),
  );

const templateRow = (change: Row = {}): Row => ({
  tenant_id: tenant.id,
  round_id: round,
  trigger: 'stage_entered',
  stage_id: stage,
  title: 'Check the budget',
  due_days: 5,
  assign_to: 'owner',
  position: 1,
  created_by: member,
  updated_by: member,
  ...change,
});

/** The SQLSTATE of `text` as app_api in the test tenant, always undone, or ok. */
const asApi = (work: (client: pg.Client) => Promise<string>) =>
  asRoleIn('app_api', tenant.id, work);

const insertAs = (table: string, row: Row) =>
  asApi(async (client) => {
    const statement = insertStatement(client, table, row);
    return outcome(client, statement.text, statement.values);
  });

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    member = await addMember(client, tenant, ['programme_manager']);
    round = await addRound(client, tenant);
    stage = await addStage(client, tenant, round, { name: 'Intake', position: 1 });
  });
}, 60_000);

describe('the task tables', { timeout: 30_000 }, () => {
  it('denies app.task across tenants', () =>
    expectCrossTenantDenial('app.task', async (client, on) =>
      taskRow(on, await addMember(client, on, ['programme_manager'])),
    ));

  it('denies grants.application_task across tenants', () =>
    expectCrossTenantDenial('grants.application_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      application_id: (await addApplication(client, on)).id,
    })));

  it('denies crm.organisation_task across tenants', () =>
    expectCrossTenantDenial('crm.organisation_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      organisation_id: await addOrganisation(client, on),
    })));

  it('denies finance.payment_task across tenants', () =>
    expectCrossTenantDenial('finance.payment_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      // A payment request needs a member's session, so it is committed on its own first.
      payment_request_id: await addStaff(on).then(async (staff) =>
        addRequest(on, await addPayee(on), staff),
      ),
    })));

  it('denies finance.owed_task across tenants', () =>
    expectCrossTenantDenial('finance.owed_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      owed_id: (await addOwed(client, on, await addMember(client, on, ['programme_manager']))).owed,
    })));

  it('denies governance.meeting_task across tenants', () =>
    expectCrossTenantDenial('governance.meeting_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      meeting_id: (await addGovernanceParts(client, on)).meeting,
    })));

  it('denies funds.fund_task across tenants', () =>
    expectCrossTenantDenial('funds.fund_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      fund_id: await addFund(client, on, await addMember(client, on, ['programme_manager'])),
    })));

  it('denies governance.risk_task across tenants', () =>
    expectCrossTenantDenial('governance.risk_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      risk_id: await insertRow(
        client,
        'governance.risk',
        riskRow(on, await addMember(client, on, ['programme_manager'])),
      ),
    })));

  it('denies governance.incident_task across tenants', () =>
    expectCrossTenantDenial('governance.incident_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      incident_id: await insertRow(
        client,
        'governance.incident',
        incidentRow(on, await addMember(client, on, ['programme_manager'])),
      ),
    })));

  it('denies dca.project_task across tenants', () =>
    expectCrossTenantDenial('dca.project_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      project_id: await addProject(client, on, await addMember(client, on, ['programme_manager'])),
    })));

  it('denies fundraising.ask_task across tenants', () =>
    expectCrossTenantDenial('fundraising.ask_task', async (client, on) => ({
      tenant_id: on.id,
      task_id: await addTask(client, on),
      ask_id: await addAsk(client, on, await addMember(client, on, ['programme_manager'])),
    })));

  it('denies grants.task_template across tenants', () =>
    expectCrossTenantDenial('grants.task_template', async (client, on) => {
      const by = await addMember(client, on, ['programme_manager']);
      return {
        tenant_id: on.id,
        round_id: await addRound(client, on),
        trigger: 'award_released',
        title: 'Send the welcome pack',
        position: 1,
        created_by: by,
        updated_by: by,
      };
    }));
});

describe('app.task', { timeout: 30_000 }, () => {
  it('sets when a task is finished, and clears it when opened again', async () => {
    await asApi(async (client) => {
      const statement = insertStatement(client, 'app.task', taskRow(tenant, member));
      const {
        rows: [made],
      } = await client.query<{ id: string; done_at: Date | null }>(
        `${statement.text} RETURNING id, done_at`,
        statement.values,
      );
      expect(made?.done_at).toBeNull();
      const done = await client.query<{ done_at: Date | null; done_by: string | null }>(
        "UPDATE app.task SET status = 'done', done_by = $2 WHERE id = $1 RETURNING done_at, done_by",
        [made?.id, member],
      );
      expect(done.rows[0]?.done_at).toBeInstanceOf(Date);
      expect(done.rows[0]?.done_by).toBe(member);
      const open = await client.query<{ done_at: Date | null; done_by: string | null }>(
        "UPDATE app.task SET status = 'open' WHERE id = $1 RETURNING done_at, done_by",
        [made?.id],
      );
      expect(open.rows[0]).toEqual({ done_at: null, done_by: null });
      return 'ok';
    });
  });

  it('refuses a task nobody made unless a template made it', async () => {
    expect(await insertAs('app.task', taskRow(tenant, member, { created_by: null }))).toBe('23514');
    expect(
      await insertAs(
        'app.task',
        taskRow(tenant, member, { created_by: null, updated_by: null, automatic: true }),
      ),
    ).toBe('ok');
  });

  it.each([
    ['blank', ''],
    ['untrimmed', ' Chase it'],
    ['over the limit', 'x'.repeat(201)],
    ['on two lines', 'Chase\nit'],
  ])('refuses a title that is %s', async (_name, title) => {
    expect(await insertAs('app.task', taskRow(tenant, member, { title }))).toBe('23514');
  });

  it('refuses detail over the limit and keeps line breaks inside it', async () => {
    expect(await insertAs('app.task', taskRow(tenant, member, { detail: 'x'.repeat(2001) }))).toBe(
      '23514',
    );
    expect(await insertAs('app.task', taskRow(tenant, member, { detail: 'First\nSecond' }))).toBe(
      'ok',
    );
  });

  it('is not deleted by the API, and keeps who made it', async () => {
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.task', taskRow(tenant, member)),
    );
    expect(
      await asApi((client) => outcome(client, 'DELETE FROM app.task WHERE id = $1', [id])),
    ).toBe('42501');
    expect(
      await asMigratorIn(tenant.id, (client) =>
        outcome(client, 'UPDATE app.task SET created_by = NULL, automatic = true WHERE id = $1', [
          id,
        ]),
      ),
    ).toBe('23514');
  });
});

describe('the links', { timeout: 30_000 }, () => {
  it('links a task to one record, once', async () => {
    const { task, application } = await asMigratorIn(tenant.id, async (client) => ({
      task: await insertRow(client, 'app.task', taskRow(tenant, member)),
      application: (await addApplication(client, tenant)).id,
    }));
    const row = { tenant_id: tenant.id, task_id: task, application_id: application };
    expect(
      await asApi(async (client) => {
        const statement = insertStatement(client, 'grants.application_task', row);
        await client.query(statement.text, statement.values);
        return outcome(client, statement.text, statement.values);
      }),
    ).toBe('23505');
  });

  it('is never changed or deleted by the API, bar a merge moving an organisation', async () => {
    const { link, organisation, other } = await asMigratorIn(tenant.id, async (client) => {
      const task = await insertRow(client, 'app.task', taskRow(tenant, member));
      const organisation = await addOrganisation(client, tenant);
      return {
        organisation,
        other: await addOrganisation(client, tenant),
        link: await insertRow(client, 'crm.organisation_task', {
          tenant_id: tenant.id,
          task_id: task,
          organisation_id: organisation,
        }),
      };
    });
    expect(organisation).not.toBe(other);
    await asApi(async (client) => {
      expect(await outcome(client, 'DELETE FROM crm.organisation_task WHERE id = $1', [link])).toBe(
        '42501',
      );
      expect(
        await outcome(
          client,
          'UPDATE crm.organisation_task SET organisation_id = $2 WHERE id = $1',
          [link, other],
        ),
      ).toBe('ok');
      expect(await outcome(client, 'DELETE FROM grants.application_task')).toBe('42501');
      expect(await outcome(client, 'UPDATE finance.payment_task SET task_id = task_id')).toBe(
        '42501',
      );
      expect(await outcome(client, 'DELETE FROM governance.meeting_task')).toBe('42501');
      expect(await outcome(client, 'DELETE FROM funds.fund_task')).toBe('42501');
      expect(await outcome(client, 'DELETE FROM dca.project_task')).toBe('42501');
      expect(await outcome(client, 'DELETE FROM fundraising.ask_task')).toBe('42501');
      return 'ok';
    });
  });
});

describe('grants.task_template', { timeout: 30_000 }, () => {
  it('takes a template made on entering a stage, for the owner', async () => {
    expect(await insertAs('grants.task_template', templateRow())).toBe('ok');
  });

  it('names a stage exactly when made on entering one', async () => {
    expect(await insertAs('grants.task_template', templateRow({ stage_id: null }))).toBe('23514');
    expect(await insertAs('grants.task_template', templateRow({ trigger: 'award_released' }))).toBe(
      '23514',
    );
  });

  it('names a member exactly when made for a chosen one', async () => {
    expect(await insertAs('grants.task_template', templateRow({ assign_to: 'member' }))).toBe(
      '23514',
    );
    expect(await insertAs('grants.task_template', templateRow({ assignee_id: member }))).toBe(
      '23514',
    );
    expect(
      await insertAs(
        'grants.task_template',
        templateRow({ assign_to: 'member', assignee_id: member }),
      ),
    ).toBe('ok');
  });

  it.each([
    ['due more than a year later', { due_days: 366 }],
    ['due before it is made', { due_days: -1 }],
    ['for a trigger the platform does not know', { trigger: 'whenever', stage_id: null }],
  ])('refuses a template %s', async (_name, change) => {
    expect(await insertAs('grants.task_template', templateRow(change))).toBe('23514');
  });
});
