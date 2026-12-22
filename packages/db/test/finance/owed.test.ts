// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed (migration 0404): each table refuses another tenant's rows,
// the dates agreed add up to what is owed, no more is received than that,
// and nothing is written off unless another member approved it. The link to
// a task is tested with the other tools' in ../app/tasks.test.ts.

import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { asMember, attempt, committedAs, decide, type Member } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial, type RowFactory, type RowInserter } from '../cross-tenant.ts';
import { addOrganisation, addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  insertStatement,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addStaff, ask } from './fixtures.ts';
import {
  addOwed,
  addWriteOffWorkflow,
  owedRow,
  planRow,
  receiptRow,
  WRITE_OFF,
} from './owed-fixtures.ts';

const staff = (...[client, tenant]: Parameters<RowFactory>): Promise<string> =>
  addMember(client, tenant, ['programme_manager']);

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'finance.owed_settings': async (client, tenant) => ({
    tenant_id: tenant.id,
    kinds: JSON.stringify([{ key: 'unspent' }]),
    templates: JSON.stringify([{ key: 'first' }]),
    chase_days: 30,
    updated_by: await staff(client, tenant),
  }),
  'finance.owed': async (client, tenant) =>
    owedRow(tenant, await staff(client, tenant), await addOrganisation(client, tenant)),
  'finance.owed_receipt': async (client, tenant) => {
    const member = await staff(client, tenant);
    return receiptRow(tenant, member, (await addOwed(client, tenant, member)).owed);
  },
  'finance.owed_chase': async (client, tenant) => {
    const member = await staff(client, tenant);
    const { owed, payer } = await addOwed(client, tenant, member);
    return {
      tenant_id: tenant.id,
      owed_id: owed,
      payer_party_id: payer,
      way: 'call',
      chased_on: '2026-10-01',
      status: 'noted',
      created_by: member,
    };
  },
};

describe('money owed cross-tenant denial', { timeout: 180_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );

  it('finance.owed_plan', () => {
    // A plan is checked against its dates when it commits, so both go in together.
    const insert: RowInserter = (tenant, row) =>
      asMigratorIn(tenant.id, async (client) => {
        const id = await insertRow(client, 'finance.owed_plan', row);
        await insertRow(client, 'finance.owed_due', {
          tenant_id: row['tenant_id'],
          plan_id: id,
          due_on: '2026-12-31',
          amount_minor: 50_000,
        });
        return id;
      });
    return expectCrossTenantDenial(
      'finance.owed_plan',
      async (client, tenant) => {
        const member = await staff(client, tenant);
        const { owed } = await addOwed(client, tenant, member);
        return planRow(tenant, member, owed, { version: 2, reason: 'Synthetic reason.' });
      },
      insert,
    );
  });

  it('finance.owed_due', () => {
    // The dates of a plan are fixed, so each date goes in with a plan of its own.
    let version = 2;
    const factory: RowFactory = async (client, tenant) => {
      const member = await staff(client, tenant);
      const { plan } = await addOwed(client, tenant, member);
      return { tenant_id: tenant.id, plan_id: plan, due_on: '2026-12-31', amount_minor: 50_000 };
    };
    const insert: RowInserter = (tenant, row) =>
      asMigratorIn(tenant.id, async (client) => {
        const { rows } = await client.query<{ owed_id: string; created_by: string }>(
          'SELECT owed_id, created_by FROM finance.owed_plan WHERE id = $1',
          [row['plan_id']],
        );
        const first = rows[0];
        if (first === undefined) throw new Error('The first plan is missing.');
        const change = { version: version++, reason: 'Synthetic reason.' };
        const plan = planRow(tenant, first.created_by, first.owed_id, change);
        return insertRow(client, 'finance.owed_due', {
          ...row,
          plan_id: await insertRow(client, 'finance.owed_plan', plan),
        });
      });
    return expectCrossTenantDenial('finance.owed_due', factory, insert);
  });

  it('finance.owed_write_off', () => {
    const workflows = new Map<string, { member: Member; version: string }>();
    const asked = new Map<string, Member>();
    const factory: RowFactory = async (_client, tenant) => {
      let workflow = workflows.get(tenant.id);
      if (workflow === undefined) {
        const author = await addStaff(tenant);
        workflow = { member: author, version: await addWriteOffWorkflow(tenant, author) };
        workflows.set(tenant.id, workflow);
      }
      const { member, version } = workflow;
      const { owed } = await asMigratorIn(tenant.id, (client) =>
        addOwed(client, tenant, member.id),
      );
      const request = await committedAs(tenant.id, member, (client) =>
        ask(client, tenant, version, WRITE_OFF.step, member),
      );
      asked.set(request, member);
      return {
        tenant_id: tenant.id,
        owed_id: owed,
        amount_minor: 50_000,
        reason: 'Synthetic reason.',
        approval_request_id: request,
        created_by: member.id,
      };
    };
    const insert: RowInserter = (tenant, row) => {
      const member = asked.get(String(row['approval_request_id']));
      if (member === undefined) throw new Error('No member asked for this write-off.');
      return committedAs(tenant.id, member, (client) =>
        insertRow(client, 'finance.owed_write_off', row),
      );
    };
    return expectCrossTenantDenial('finance.owed_write_off', factory, insert);
  });
});

describe('the rules of money owed', { timeout: 60_000 }, () => {
  let tenant: TestTenant;
  let clerk: Member;
  let approver: Member;
  let version: string;

  beforeAll(async () => {
    tenant = await createTestTenant();
    [clerk, approver] = [await addStaff(tenant), await addStaff(tenant)];
    version = await addWriteOffWorkflow(tenant, clerk);
  }, 60_000);

  type Client = Parameters<Parameters<typeof asMember>[2]>[0];
  const add = (client: Client, table: string, row: Row, keep = false): Promise<string> => {
    const { text, values } = insertStatement(client, table, row);
    return attempt(client, text, values, keep);
  };
  const making = (change?: Row) =>
    asMigratorIn(tenant.id, (client) => addOwed(client, tenant, clerk.id, change));

  it('has dates that add up to what is owed', async () => {
    await expect(
      asMigratorIn(tenant.id, async (client) => {
        const payer = await addOrganisation(client, tenant);
        const owed = await insertRow(client, 'finance.owed', owedRow(tenant, clerk.id, payer));
        const plan = await insertRow(client, 'finance.owed_plan', planRow(tenant, clerk.id, owed));
        await insertRow(client, 'finance.owed_due', {
          tenant_id: tenant.id,
          plan_id: plan,
          due_on: '2026-09-30',
          amount_minor: 49_999,
        });
      }),
    ).rejects.toMatchObject({ constraint: 'owed_plan_total' });
    const { plan } = await making();
    await expect(
      asMigratorIn(tenant.id, (client) =>
        insertRow(client, 'finance.owed_due', {
          tenant_id: tenant.id,
          plan_id: plan,
          due_on: '2026-12-31',
          amount_minor: 1,
        }),
      ),
    ).rejects.toMatchObject({ constraint: 'owed_plan_total' });
  });

  it('gives a reason for new dates, and never changes the old ones', async () => {
    const { owed, plan } = await making();
    await asMember(tenant.id, clerk, async (client) => {
      expect(
        await add(client, 'finance.owed_plan', planRow(tenant, clerk.id, owed, { version: 2 })),
      ).toBe('23514 owed_plan_reasoned');
      expect(
        await attempt(client, 'UPDATE finance.owed_due SET amount_minor = 1 WHERE plan_id = $1', [
          plan,
        ]),
      ).toBe('42501');
    });
  });

  it('takes in no more than is owed, and only while it is open', async () => {
    const { owed } = await making();
    await asMember(tenant.id, clerk, async (client) => {
      const receipt = (amount: number, change: Row = {}) =>
        receiptRow(tenant, clerk.id, owed, { amount_minor: amount, ...change });
      expect(await add(client, 'finance.owed_receipt', receipt(50_000), true)).toBe('ok');
      expect(await add(client, 'finance.owed_receipt', receipt(1))).toBe('23514 owed_receipt_over');
      const cancel =
        "UPDATE finance.owed SET status = 'cancelled', close_reason = 'Synthetic.', closed_by = $2 WHERE id = $1";
      expect(await attempt(client, cancel, [owed, clerk.id])).toBe('23514 owed_cancel_received');
      const voided =
        "UPDATE finance.owed_receipt SET status = 'voided', voided_by = $2 WHERE owed_id = $1";
      expect(await attempt(client, voided, [owed, clerk.id], true)).toBe('ok');
      const restored =
        "UPDATE finance.owed_receipt SET status = 'recorded', voided_by = NULL WHERE owed_id = $1";
      expect(await attempt(client, restored, [owed])).toBe('23514 owed_receipt_fixed');
      expect(await attempt(client, cancel, [owed, clerk.id], true)).toBe('ok');
      expect(await add(client, 'finance.owed_receipt', receipt(1))).toBe('23514 owed_receipt_open');
      expect(await attempt(client, 'DELETE FROM finance.owed WHERE id = $1', [owed])).toBe('42501');
    });
  });

  it('keeps its amount and where it came from', async () => {
    const { owed } = await making({
      source_module: 'grants',
      source_kind: 'award',
      source_id: randomUUID(),
    });
    await asMember(tenant.id, clerk, async (client) => {
      for (const change of ['amount_minor = 1', "currency = 'EUR'", 'source_id = id']) {
        expect(
          await attempt(client, `UPDATE finance.owed SET ${change} WHERE id = $1`, [owed]),
        ).toBe('42501');
      }
    });
  });

  it('is written off only as its approval settled', async () => {
    const { owed } = await making();
    const close =
      "UPDATE finance.owed SET status = 'written_off', close_reason = 'Synthetic.', closed_by = $2 WHERE id = $1";
    const settle =
      'UPDATE finance.owed_write_off SET status = $2, settled_by = $3 WHERE owed_id = $1';
    const request = await committedAs(tenant.id, clerk, async (client) => {
      const asked = await ask(client, tenant, version, WRITE_OFF.step, clerk);
      await insertRow(client, 'finance.owed_write_off', {
        tenant_id: tenant.id,
        owed_id: owed,
        amount_minor: 50_000,
        reason: 'Synthetic reason.',
        approval_request_id: asked,
        created_by: clerk.id,
      });
      return asked;
    });
    await asMember(tenant.id, clerk, async (client) => {
      expect(await attempt(client, close, [owed, clerk.id])).toBe('23514 owed_write_off_needed');
      expect(await attempt(client, settle, [owed, 'applied', clerk.id])).toBe(
        '23514 owed_write_off_approval_needed',
      );
    });
    await asMember(tenant.id, approver, async (client) => {
      await decide(client, tenant.id, request, approver);
      await client.query(
        "UPDATE app.approval_request SET status = 'approved', closed_by = $2 WHERE id = $1",
        [request, approver.id],
      );
      expect(await attempt(client, settle, [owed, 'applied', approver.id], true)).toBe('ok');
      expect(await attempt(client, close, [owed, approver.id], true)).toBe('ok');
      expect(await attempt(client, settle, [owed, 'withdrawn', approver.id])).toBe(
        '23514 owed_write_off_settled_fixed',
      );
    });
  });

  it('keeps an email to a person, and a note of anything else', async () => {
    const { owed, payer } = await making();
    const person = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const row = (change: Row): Row => ({
      tenant_id: tenant.id,
      owed_id: owed,
      payer_party_id: payer,
      way: 'email',
      chased_on: '2026-10-01',
      person_id: person,
      subject: 'What you owe',
      body: 'Synthetic words.',
      status: 'waiting',
      created_by: clerk.id,
      ...change,
    });
    await asMember(tenant.id, clerk, async (client) => {
      expect(await add(client, 'finance.owed_chase', row({}))).toBe('ok');
      for (const change of [
        { person_id: null },
        { status: 'noted' },
        { way: 'call' },
        { body: null },
      ]) {
        expect(await add(client, 'finance.owed_chase', row(change))).toBe('23514 owed_chase_shape');
      }
      expect(await add(client, 'finance.owed_chase', row({ subject: 'Two\nlines' }))).toBe(
        '23514 owed_chase_subject_text',
      );
    });
  });
});
