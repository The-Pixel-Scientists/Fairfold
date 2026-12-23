// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables of Activities that name a partner, a supplier or a grantee,
// against the test database. Subject access, as app_worker, lists what is
// held about one of them and nobody else. Erasure, as app_worker after the
// party is erased, empties what staff wrote about them and keeps what was
// bought and agreed. A merge, as app_api, moves the loser's rows to the
// survivor, except where the survivor already has that part in the project,
// and an unmerge gives them back.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addProject,
  addStaff,
  contractPaymentRow,
  contractRow,
  purchaseRow,
  quoteRow,
  supportRow,
} from '../../../../packages/db/test/dca/fixtures.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { dcaErasure } from './erasure.ts';
import { dcaRepoint } from './repoint.ts';
import { dcaSubjectData, subjectTables } from './subject-data.ts';

/** One person's rows, by table. */
interface Rows {
  readonly partner: string;
  readonly quote: string;
  readonly contract: string;
  readonly payment: string;
  readonly support: string;
}

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly project: string;
  readonly person: string;
  readonly rows: Rows;
  /** Takes the same part in the same project, and is never erased. */
  readonly bystander: string;
  readonly theirs: Rows;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;
let a: Fixture;
let b: Fixture;

const NAMING = {
  'dca.partner': 'party_id',
  'dca.quote': 'supplier_party_id',
  'dca.contract': 'supplier_party_id',
  'dca.support': 'grantee_party_id',
} as const;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  const { id: member } = await addStaff(tenant);
  return asMigratorIn(tenant.id, async (client) => {
    const project = await addProject(client, tenant, member);
    const add = async (party: string): Promise<Rows> => {
      const purchase = await insertRow(
        client,
        'dca.purchase',
        purchaseRow(tenant, member, project),
      );
      const contract = await insertRow(
        client,
        'dca.contract',
        contractRow(tenant, member, { project, supplier: party }),
      );
      return {
        partner: await insertRow(client, 'dca.partner', {
          tenant_id: tenant.id,
          project_id: project,
          party_id: party,
          role_key: 'adviser',
          note: 'Synthetic note about a partner.',
          created_by: member,
        }),
        quote: await insertRow(
          client,
          'dca.quote',
          quoteRow(
            tenant,
            member,
            { purchase, supplier: party },
            { note: 'Synthetic quote note.' },
          ),
        ),
        contract,
        payment: await insertRow(
          client,
          'dca.contract_payment',
          contractPaymentRow(tenant, member, contract),
        ),
        support: await insertRow(client, 'dca.support', supportRow(tenant, member, party)),
      };
    };
    const person = await addPerson(client, tenant, { given_name: 'Ada' });
    const bystander = await addPerson(client, tenant, { given_name: 'Grace' });
    return {
      tenant,
      member,
      project,
      person,
      rows: await add(person),
      bystander,
      theirs: await add(bystander),
    };
  });
}

const inWorker = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(fixture.tenant.id), work);
const inApi = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(fixture.tenant.id), work);

const stored = (fixture: Fixture, table: keyof typeof NAMING) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown> & { id: string }>(
      `SELECT * FROM ${table}`,
    );
    return new Map(rows.map((row) => [row.id, row]));
  });

beforeAll(async () => {
  const workerSettings = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    password: workerSettings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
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
}, 120_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('dcaSubjectData', { timeout: 60_000 }, () => {
  it('lists every column of the tables that name someone, which the worker may read', async () => {
    await asMigratorIn(a.tenant.id, async (client) => {
      for (const [table, { columns }] of Object.entries(subjectTables)) {
        const { rows } = await client.query<{ name: string; ok: boolean }>(
          `SELECT column_name AS name,
                  has_column_privilege('app_worker', $1, column_name, 'SELECT') AS ok
             FROM information_schema.columns WHERE table_schema || '.' || table_name = $1`,
          [table],
        );
        expect(columns.map(([name]) => name).toSorted()).toEqual(
          rows.map((row) => row.name).toSorted(),
        );
        expect(rows.filter((row) => !row.ok)).toEqual([]);
      }
    });
  });

  it("gives what is held about one person, and nobody else's", async () => {
    const data = await inWorker(a, (tx) => dcaSubjectData.subjectData(tx, a.person));
    expect(Object.keys(data).toSorted()).toEqual(Object.keys(subjectTables).toSorted());
    expect(data['dca.partner']).toHaveLength(1);
    expect(data['dca.partner']?.[0]?.['dca.partner.note']).toEqual({
      value: 'Synthetic note about a partner.',
      sensitivity: 'personal',
    });
    expect(data['dca.quote']?.[0]?.['dca.quote.id']?.value).toBe(a.rows.quote);
    expect(data['dca.contract_payment']?.[0]?.['dca.contract_payment.id']?.value).toBe(
      a.rows.payment,
    );
    expect(data['dca.support']).toHaveLength(1);

    const elsewhere = await inWorker(a, (tx) => dcaSubjectData.subjectData(tx, b.person));
    expect(Object.values(elsewhere).flat()).toEqual([]);
  });
});

describe('dcaRepoint', { timeout: 60_000 }, () => {
  it("moves the loser's rows to the survivor, and an unmerge gives them back", async () => {
    const survivor = await asMigratorIn(b.tenant.id, (client) => addPerson(client, b.tenant));
    const parties = { loserId: b.person, survivorId: survivor, kind: 'person' as const };
    const moved = await inApi(b, (tx) => dcaRepoint.repoint(tx, parties));
    const rows = [
      { table: 'dca.partner', rowId: b.rows.partner, change: 'repointed' as const },
      { table: 'dca.quote', rowId: b.rows.quote, change: 'repointed' as const },
      { table: 'dca.contract', rowId: b.rows.contract, change: 'repointed' as const },
      { table: 'dca.support', rowId: b.rows.support, change: 'repointed' as const },
    ];
    expect(moved).toEqual({ ok: true, rows });
    for (const { table, rowId } of rows) {
      const name = table as keyof typeof NAMING;
      expect((await stored(b, name)).get(rowId)?.[NAMING[name]]).toBe(survivor);
      expect([...(await stored(b, name)).values()].map((row) => row[NAMING[name]])).toContain(
        b.bystander,
      );
    }

    const restored = await inApi(b, (tx) => dcaRepoint.restore(tx, { ...parties, rows }));
    expect(restored).toMatchObject({ ok: true });
    for (const { table, rowId } of rows) {
      const name = table as keyof typeof NAMING;
      expect((await stored(b, name)).get(rowId)?.[NAMING[name]]).toBe(b.person);
    }
  });

  it('leaves a part in a project the survivor already has', async () => {
    const moved = await inApi(b, (tx) =>
      dcaRepoint.repoint(tx, { loserId: b.person, survivorId: b.bystander, kind: 'person' }),
    );
    expect(moved.ok && moved.rows.map((row) => row.table)).toEqual([
      'dca.quote',
      'dca.contract',
      'dca.support',
    ]);
    expect((await stored(b, 'dca.partner')).get(b.rows.partner)?.['party_id']).toBe(b.person);
  });
});

describe('dcaErasure', { timeout: 60_000 }, () => {
  const nothing = { 'dca.partner': 0, 'dca.quote': 0, 'dca.support': 0 };
  const notes = async (rows: Rows) => [
    (await stored(a, 'dca.partner')).get(rows.partner)?.['note'],
    (await stored(a, 'dca.quote')).get(rows.quote)?.['note'],
    (await stored(a, 'dca.support')).get(rows.support)?.['note'],
  ];

  it('empties the notes about someone once they are erased, and never before', async () => {
    const subject = {
      partyId: a.person,
      givenName: null,
      familyName: null,
      email: null,
      accountId: null,
    };
    expect(await inWorker(a, (tx) => dcaErasure.erase(tx, [subject]))).toEqual(nothing);
    const before = await notes(a.theirs);

    await asMigratorIn(a.tenant.id, (client) =>
      addErasureRequest(client, a.tenant, a.member, a.person),
    );
    const counts = await inWorker(a, async (tx) => {
      const subjects = (await partyErasureTarget(tx, a.person))?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return dcaErasure.erase(tx, subjects);
    });
    expect(counts).toEqual({ 'dca.partner': 1, 'dca.quote': 1, 'dca.support': 1 });
    expect(await notes(a.rows)).toEqual(['', '', '']);
    expect(await notes(a.theirs)).toEqual(before);
    expect((await stored(a, 'dca.contract')).get(a.rows.contract)).toMatchObject({
      value_minor: '850000',
    });
    expect(await inWorker(a, (tx) => dcaErasure.erase(tx, [subject]))).toEqual(nothing);
  });

  it('lets nobody write about them again', async () => {
    const add = asMigratorIn(a.tenant.id, (client) =>
      insertRow(client, 'dca.support', supportRow(a.tenant, a.member, a.person)),
    );
    await expect(add).rejects.toThrow(/erased party/);
  });
});
