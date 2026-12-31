// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments in subject access and erasure (migration 0391), against the test
// database. Subject access, as app_worker, lists a payee's bank details
// versions, approvals, checks, payments and run items, with every sealed
// value shown only as held, and nobody else's. Erasure, as app_worker after
// the party is erased, deletes the details of every version no run used and
// keeps the details a run paid to; the database refuses any other change to
// an erased payee's version.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { committedAs } from '../../../../packages/db/test/app/workflow-fixtures.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import {
  addApprovedVersion,
  addRequest,
  addRun,
  addStaff,
  addWorkflows,
  proposeVersion,
  type Member,
} from '../../../../packages/db/test/finance/fixtures.ts';
import { addOwed, linkRow, recordRow } from '../../../../packages/db/test/finance/owed-fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { financeDb, type Tx } from './context.ts';
import { financeErasure, keptUntil } from './erasure.ts';
import { financeSubjectData, SEALED } from './subject-data.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly maker: Member;
  /** Paid once through a run, then gave new details still waiting. */
  readonly person: string;
  /** Has approved details nobody used, and is never erased. */
  readonly bystander: string;
  readonly paid: string;
  readonly waiting: string;
  readonly request: string;
}

let worker: ReturnType<typeof createDatabase<unknown>>;
let api: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  const [maker, first, second] = [
    await addStaff(tenant),
    await addStaff(tenant),
    await addStaff(tenant),
  ];
  const workflows = await addWorkflows(tenant, maker);
  const [person, bystander] = await asMigratorIn(tenant.id, async (client) => [
    await addPerson(client, tenant, { given_name: 'Ada' }),
    await addPerson(client, tenant, { given_name: 'Grace' }),
  ]);
  const { version: paid } = await addApprovedVersion(tenant, workflows, maker, [first, second], {
    payee: person,
  });
  await addApprovedVersion(tenant, workflows, maker, [first, second], { payee: bystander });
  const request = await addRequest(tenant, person, maker);
  await addRun(tenant, maker, [request]);
  const { version: waiting } = await proposeVersion(tenant, workflows, maker, person);
  return { tenant, maker, person, bystander, paid, waiting, request };
}

const inWorker = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(fixture.tenant.id), work);

const versions = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{
      id: string;
      payee_party_id: string;
      account_number: Buffer | null;
      details_deleted_at: Date | null;
      status: string;
    }>(
      'SELECT id, payee_party_id, account_number, details_deleted_at, status FROM finance.bank_account_version',
    );
    return rows;
  });

const subject = (partyId: string) => ({
  partyId,
  givenName: null,
  familyName: null,
  email: null,
  accountId: null,
});

beforeAll(async () => {
  const settings = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    password: settings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  // Staff read what stays before they start an erasure, so the API's role reads it.
  const apiSettings = databaseSettings('app_api', 4);
  api = createDatabase<unknown>({
    host: apiSettings.host,
    port: apiSettings.port,
    database: apiSettings.database,
    password: apiSettings.password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 180_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('financeSubjectData', { timeout: 60_000 }, () => {
  it("lists the payee's versions, checks, payments and run items, sealed values only as held", async () => {
    const data = await inWorker(a, (tx) => financeSubjectData.subjectData(tx, a.person));

    const ids = (table: string) =>
      (data[table] ?? []).map((row) => row[`${table}.id`]?.value).sort();
    expect(ids('finance.bank_account_version')).toEqual([a.paid, a.waiting].sort());
    expect(data['finance.bank_account_version_approval']).toHaveLength(2);
    expect(data['finance.bank_account_verification']).toHaveLength(2);
    expect(ids('finance.payment_request')).toEqual([a.request]);
    expect(data['finance.payment_run_item']).toHaveLength(1);

    const paid = data['finance.bank_account_version']?.find(
      (row) => row['finance.bank_account_version.id']?.value === a.paid,
    );
    expect(paid).toMatchObject({
      'finance.bank_account_version.account_number': { value: SEALED, sensitivity: 'personal' },
      'finance.bank_account_version.fingerprint': { value: SEALED, sensitivity: 'personal' },
      'finance.bank_account_version.roll_number': { value: null, sensitivity: 'personal' },
      'finance.bank_account_version.account_last4': { value: '4321', sensitivity: 'personal' },
      'finance.bank_account_version.status': { value: 'approved', sensitivity: 'internal' },
    });
    expect(data['finance.payment_request']?.[0]).toMatchObject({
      'finance.payment_request.due_on': { value: '2027-04-01' },
    });
    expect(JSON.stringify(data)).not.toContain(a.bystander);
  });

  it("answers nothing for another tenant's payee", async () => {
    const data = await inWorker(a, (tx) => financeSubjectData.subjectData(tx, b.person));
    expect(Object.values(data).every((rows) => rows.length === 0)).toBe(true);
  });
});

describe('financeErasure', { timeout: 60_000 }, () => {
  it('deletes nothing until the party is erased, and nothing for another tenant', async () => {
    expect(await inWorker(a, (tx) => financeErasure.erase(tx, [subject(a.person)]))).toEqual({
      'finance.accounts_record': 0,
      'finance.bank_account_version': 0,
      'finance.owed_chase': 0,
      'finance.payment_run_cancelled_item': 0,
      'finance.payment_run_item': 0,
    });
    expect(await inWorker(b, (tx) => financeErasure.erase(tx, [subject(a.person)]))).toEqual({
      'finance.accounts_record': 0,
      'finance.bank_account_version': 0,
      'finance.owed_chase': 0,
      'finance.payment_run_cancelled_item': 0,
      'finance.payment_run_item': 0,
    });
    expect((await versions(a)).every((row) => row.details_deleted_at === null)).toBe(true);
  });

  it('says it keeps what a payment run used, with no end while that run is unpaid', async () => {
    const kept = (fixture: Fixture, ids: readonly string[]) =>
      withTenant(
        api,
        trustedTenantId(fixture.tenant.id),
        async (tx: Tx) => (await financeErasure.kept?.(tx, ids)) ?? [],
      );
    const paid = {
      basis: 'payment_records',
      table: 'finance.bank_account_version',
      count: 1,
      until: null,
    };
    expect(await kept(a, [a.person])).toEqual([paid]);
    expect(await kept(a, [a.bystander])).toEqual([]);
    expect(await kept(a, [])).toEqual([]);
    expect(await kept(b, [a.person])).toEqual([]);
  });

  it('keeps them for seven years from the last payment, a leap day included', () => {
    expect(keptUntil('2026-12-22')).toBe('2033-12-22');
    expect(keptUntil('2028-02-29')).toBe('2035-03-01');
  });

  it('deletes the details no run used, keeps the ones a run paid to, and a repeat deletes nothing', async () => {
    await asMigratorIn(a.tenant.id, (client) =>
      addErasureRequest(client, a.tenant, a.maker.id, a.person),
    );
    const counts = await inWorker(a, async (tx) => {
      const target = await partyErasureTarget(tx, a.person);
      const subjects = target?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return financeErasure.erase(tx, subjects);
    });

    expect(counts).toEqual({
      'finance.accounts_record': 0,
      'finance.bank_account_version': 1,
      'finance.owed_chase': 0,
      'finance.payment_run_cancelled_item': 0,
      'finance.payment_run_item': 0,
    });
    const rows = await versions(a);
    const waiting = rows.find((row) => row.id === a.waiting);
    expect(waiting).toMatchObject({ account_number: null, status: 'proposed' });
    expect(waiting?.details_deleted_at).not.toBeNull();
    expect(rows.find((row) => row.id === a.paid)?.account_number).not.toBeNull();
    expect(rows.find((row) => row.payee_party_id === a.bystander)?.account_number).not.toBeNull();

    const again = await inWorker(a, (tx) => financeErasure.erase(tx, [subject(a.person)]));
    expect(again).toEqual({
      'finance.accounts_record': 0,
      'finance.bank_account_version': 0,
      'finance.owed_chase': 0,
      'finance.payment_run_cancelled_item': 0,
      'finance.payment_run_item': 0,
    });
  });

  it('clears the name a run kept for an erased payee, and nothing else it held (#1142)', async () => {
    const { tenant, maker } = a;
    const person = await asMigratorIn(tenant.id, (client) =>
      addPerson(client, tenant, { given_name: 'Olu' }),
    );
    const staff = [await addStaff(tenant), await addStaff(tenant)] as const;
    await addApprovedVersion(tenant, await addWorkflows(tenant, maker), maker, [...staff], {
      payee: person,
    });
    const request = await addRequest(tenant, person, maker);
    const named = async () => {
      const run = await addRun(tenant, maker, []);
      await committedAs(tenant.id, maker, (client) =>
        insertRow(client, 'finance.payment_run_item', {
          tenant_id: tenant.id,
          run_id: run,
          request_id: request,
          payee_name: 'Olu',
        }),
      );
      return run;
    };
    const cancelled = await named();
    await committedAs(tenant.id, maker, async (client) => {
      await client.query(`UPDATE finance.payment_run SET status = 'cancelled' WHERE id = $1`, [
        cancelled,
      ]);
      await client.query('DELETE FROM finance.payment_run_item WHERE run_id = $1', [cancelled]);
    });
    await named();
    const items = () =>
      asMigratorIn(tenant.id, async (client) => {
        const { rows } = await client.query<{ payee_name: string | null; amount_minor: string }>(
          `SELECT payee_name, amount_minor FROM finance.payment_run_item WHERE payee_party_id = $1
           UNION ALL
           SELECT payee_name, amount_minor FROM finance.payment_run_cancelled_item
            WHERE payee_party_id = $1`,
          [person],
        );
        return rows;
      });
    const [before] = await items();
    expect(before?.payee_name).toBe('Olu');
    expect(await items()).toEqual([before, before]);

    // Nobody changes the name while the payee is on record.
    await expect(
      inWorker(a, (tx) =>
        financeDb(tx)
          .updateTable('finance.payment_run_item')
          .set({ payee_name: null })
          .where('payee_party_id', '=', person)
          .execute(),
      ),
    ).rejects.toThrow(/never changes/);
    await asMigratorIn(tenant.id, (client) => addErasureRequest(client, tenant, maker.id, person));
    const counts = await inWorker(a, async (tx) => {
      const subjects = (await partyErasureTarget(tx, person))?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return financeErasure.erase(tx, subjects);
    });
    expect(counts).toMatchObject({
      'finance.payment_run_cancelled_item': 1,
      'finance.payment_run_item': 1,
    });
    const after = { ...before, payee_name: null };
    expect(await items()).toEqual([after, after]);
  });

  it('clears the words about someone from their reminders and from what the accounts package said', async () => {
    const { tenant, maker } = a;
    const person = await asMigratorIn(tenant.id, async (client) => {
      const owing = await addPerson(client, tenant, { given_name: 'Ida' });
      const { owed } = await addOwed(client, tenant, maker.id);
      const chase = {
        tenant_id: tenant.id,
        owed_id: owed,
        payer_party_id: owing,
        way: 'email',
        chased_on: '2026-10-01',
        person_id: owing,
        subject: 'What you owe',
        body: 'Dear Ida',
        created_by: maker.id,
      };
      await insertRow(client, 'finance.owed_chase', { ...chase, status: 'waiting' });
      await insertRow(client, 'finance.owed_chase', { ...chase, status: 'sent' });
      const link = await insertRow(client, 'finance.accounts_link', linkRow(tenant, maker.id));
      await insertRow(
        client,
        'finance.accounts_record',
        recordRow(tenant, maker.id, link, randomUUID(), {
          party_id: owing,
          status: 'failed',
          problem: 'refused',
          problem_detail: 'Ida is not a contact.',
        }),
      );
      await addErasureRequest(client, tenant, maker.id, owing);
      return owing;
    });
    const counts = await inWorker(a, async (tx) => {
      const subjects = (await partyErasureTarget(tx, person))?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return financeErasure.erase(tx, subjects);
    });
    expect(counts).toEqual({
      'finance.accounts_record': 1,
      'finance.bank_account_version': 0,
      'finance.owed_chase': 2,
      'finance.payment_run_cancelled_item': 0,
      'finance.payment_run_item': 0,
    });
    await asMigratorIn(tenant.id, async (client) => {
      const chases = await client.query(
        'SELECT status, subject, body FROM finance.owed_chase ORDER BY status',
      );
      expect(chases.rows).toEqual([
        { status: 'sent', subject: null, body: null },
        { status: 'skipped', subject: null, body: null },
      ]);
      const records = await client.query(
        'SELECT problem, problem_detail FROM finance.accounts_record',
      );
      expect(records.rows).toEqual([{ problem: 'refused', problem_detail: null }]);
      await expect(
        client.query("UPDATE finance.accounts_record SET problem_detail = 'Ida again'"),
      ).rejects.toThrow(/erased party/);
    });
  });

  it("refuses any other change to an erased payee's version, and keeps paid details", async () => {
    const change = (sql: string, id: string) =>
      asMigratorIn(a.tenant.id, (client) => client.query(sql, [id]));

    await expect(
      change(
        "UPDATE finance.bank_account_version SET cop_result = 'unavailable' WHERE id = $1",
        a.waiting,
      ),
    ).rejects.toThrow(/erased party/);
    await expect(
      change('UPDATE finance.bank_account_version SET account_number = NULL WHERE id = $1', a.paid),
    ).rejects.toThrow(/keeps its details/);
  });
});
