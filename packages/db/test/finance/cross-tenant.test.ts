// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every finance table (architecture rule 2). Each
// row is added as the server adds it, through a member's session, because
// the tables' triggers take the member from the session.

import { describe, it } from 'vitest';

import { committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial, type RowFactory, type RowInserter } from '../cross-tenant.ts';
import { insertRow, type Row, type TestTenant } from '../tenants.ts';
import {
  addApprovedVersion,
  addPayee,
  addRequest,
  addRun,
  addStaff,
  addWorkflows,
  ask,
  BANK_DETAILS,
  PAYMENT_RUN,
  proposeVersion,
  requestRow,
  versionRow,
  type Member,
} from './fixtures.ts';

/** Who adds each factory's row: the member a column of the row names, or the one kept for it. */
const actors = new Map<string, Member>();
const keep = (key: string, member: Member): Member => {
  actors.set(key, member);
  return member;
};

const KEYS = [
  'proposed_by',
  'verified_by',
  'requested_by',
  'created_by',
  'approval_request_id',
  'run_id',
  'updated_by',
];

const insertAs =
  (table: string): RowInserter =>
  (tenant, row) => {
    const key = KEYS.map((column) => row[column]).find((value) => actors.has(String(value)));
    const member = actors.get(String(key));
    if (!member) throw new Error(`No member was kept to add a row to ${table}.`);
    return committedAs(tenant.id, member, (client) => insertRow(client, table, row));
  };

/** A payee who can be paid now, a waiting request for it, and the member who makes runs. */
async function payable(tenant: TestTenant) {
  const [clerk, checkerA, checkerB, maker] = await Promise.all([
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
    addStaff(tenant),
  ]);
  const workflows = await addWorkflows(tenant, clerk);
  const { payee } = await addApprovedVersion(tenant, workflows, clerk, [checkerA, checkerB]);
  const request = await addRequest(tenant, payee, maker);
  return { workflows, maker, request };
}

// The factories commit what a row refers to through their own connections,
// because those parts are made through app_api too. None adds another row to
// the table under test.
const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'finance.bank_account_version': async (_client, tenant): Promise<Row> => {
    const clerk = await addStaff(tenant);
    return versionRow(tenant, await addPayee(tenant), keep(clerk.id, clerk));
  },
  'finance.bank_account_version_approval': async (_client, tenant) => {
    const clerk = await addStaff(tenant);
    const workflows = await addWorkflows(tenant, clerk);
    const payee = await addPayee(tenant);
    return committedAs(tenant.id, clerk, async (client) => {
      const version = await insertRow(
        client,
        'finance.bank_account_version',
        versionRow(tenant, payee, clerk),
      );
      const request = await ask(client, tenant, workflows.bankDetails, BANK_DETAILS.step, clerk);
      keep(request, clerk);
      return { tenant_id: tenant.id, version_id: version, approval_request_id: request };
    });
  },
  'finance.bank_account_verification': async (_client, tenant) => {
    const [clerk, checker] = [await addStaff(tenant), await addStaff(tenant)];
    const workflows = await addWorkflows(tenant, clerk);
    const { version } = await proposeVersion(tenant, workflows, clerk, await addPayee(tenant));
    return {
      tenant_id: tenant.id,
      version_id: version,
      verified_by: keep(checker.id, checker).id,
      method: 'phone_on_record',
    };
  },
  'finance.payment_request': async (_client, tenant) => {
    const member = await addStaff(tenant);
    return requestRow(tenant, await addPayee(tenant), keep(member.id, member));
  },
  'finance.payment_run': async (_client, tenant) => {
    const member = await addStaff(tenant);
    return { tenant_id: tenant.id, created_by: keep(member.id, member).id };
  },
  'finance.payment_run_item': async (_client, tenant) => {
    const { maker, request } = await payable(tenant);
    const run = await addRun(tenant, maker, []);
    keep(run, maker);
    return { tenant_id: tenant.id, run_id: run, request_id: request };
  },
  'finance.payment_run_cancelled_item': async (_client, tenant) => {
    const { maker, request } = await payable(tenant);
    const run = await addRun(tenant, maker, [request]);
    keep(run, maker);
    // Cancelled with its item still in it, as it is just before the item leaves.
    return committedAs(tenant.id, maker, async (client) => {
      await client.query(`UPDATE finance.payment_run SET status = 'cancelled' WHERE id = $1`, [
        run,
      ]);
      const { rows } = await client.query<Row>(
        'SELECT * FROM finance.payment_run_item WHERE run_id = $1',
        [run],
      );
      return rows[0] ?? {};
    });
  },
  'finance.payment_run_approval': async (_client, tenant) => {
    const { workflows, maker, request } = await payable(tenant);
    const run = await addRun(tenant, maker, [request]);
    const approval = await committedAs(tenant.id, maker, (client) =>
      ask(client, tenant, workflows.paymentRun, PAYMENT_RUN.step, maker),
    );
    keep(approval, maker);
    return { tenant_id: tenant.id, payment_run_id: run, approval_request_id: approval };
  },
  'finance.reference': async (_client, tenant) => {
    const clerk = await addStaff(tenant);
    return {
      tenant_id: tenant.id,
      payee_party_id: await addPayee(tenant),
      reference: 'SUP-0001',
      updated_by: keep(clerk.id, clerk).id,
    };
  },
  'finance.ledger_layout': async (_client, tenant) => {
    const clerk = await addStaff(tenant);
    return {
      tenant_id: tenant.id,
      columns: ['date', 'amount'],
      date_format: 'iso',
      amount_format: 'pounds',
      header: true,
      updated_by: keep(clerk.id, clerk).id,
    };
  },
};

describe('finance cross-tenant denial', { timeout: 180_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory, insertAs(table)),
  );
});
