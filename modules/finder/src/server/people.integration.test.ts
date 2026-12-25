// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one finder table that names a person, against the test database.
// Subject access, as app_worker, lists the funders somebody is kept for, and
// nobody else's. Erasure, as app_worker after the person is erased, takes
// them off every funder. A merge, as app_api, moves the loser's places to
// the survivor, and keeps one where both had one.

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import { funderRow } from '../../../../packages/db/test/finder/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { finderErasure } from './erasure.ts';
import { finderRepoint } from './repoint.ts';
import { finderSubjectData } from './subject-data.ts';

const TABLE = 'finder.funder_contact';

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  /** At both funders. */
  readonly person: string;
  /** At the first alone, and never erased. */
  readonly bystander: string;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const member = await addMember(client, tenant);
    const person = await addPerson(client, tenant);
    const bystander = await addPerson(client, tenant);
    for (const people of [[person, bystander], [person]]) {
      const funder = await insertRow(client, 'finder.funder', funderRow(tenant, member));
      for (const id of people) {
        await insertRow(client, TABLE, {
          tenant_id: tenant.id,
          funder_id: funder,
          person_id: id,
          role: 'Grants officer',
          is_main: id === person,
          created_by: member,
          updated_by: member,
        });
      }
    }
    return { tenant, member, person, bystander };
  });
}

const inWorker = <T>({ tenant }: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(tenant.id), work);
const inApi = <T>({ tenant }: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(tenant.id), work);

const people = ({ tenant }: Fixture) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ person_id: string }>(`SELECT person_id FROM ${TABLE}`);
    return rows.map((row) => row.person_id).sort();
  });

const subject = (partyId: string) => ({
  partyId,
  givenName: null,
  familyName: null,
  email: null,
  accountId: null,
});

beforeAll(async () => {
  const workerSettings = databaseSettings('app_worker', 2);
  worker = createDatabase<unknown>({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    password: workerSettings.password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
  const apiSettings = databaseSettings('app_api', 2);
  api = createDatabase<unknown>({
    host: apiSettings.host,
    port: apiSettings.port,
    database: apiSettings.database,
    password: apiSettings.password,
    role: 'app_api',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 120_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('finderSubjectData', { timeout: 60_000 }, () => {
  it("gives every column of a person's places at funders, and nobody else's", async () => {
    const { [TABLE]: rows } = await inWorker(a, (tx) =>
      finderSubjectData.subjectData(tx, a.person),
    );
    expect(rows).toHaveLength(2);
    expect(rows?.[0]?.[`${TABLE}.role`]).toEqual({
      value: 'Grants officer',
      sensitivity: 'internal',
    });
    const columns = await asMigratorIn(a.tenant.id, async (client) => {
      const found = await client.query<{ name: string }>(
        `SELECT $1 || '.' || column_name AS name FROM information_schema.columns
          WHERE table_schema || '.' || table_name = $1`,
        [TABLE],
      );
      return found.rows.map(({ name }) => name).sort();
    });
    expect(Object.keys(rows?.[0] ?? {}).sort()).toEqual(columns);
    const other = await inWorker(a, (tx) => finderSubjectData.subjectData(tx, b.person));
    expect(other).toEqual({ [TABLE]: [] });
  });
});

describe('finderRepoint', { timeout: 60_000 }, () => {
  it("moves the loser's places to the survivor, one for each funder, in this tenant alone", async () => {
    const result = await inApi(b, (tx) =>
      finderRepoint.repoint(tx, {
        loserId: b.person,
        survivorId: b.bystander,
        kind: 'person',
      }),
    );
    // Both were at the first funder, so one place there goes and only the second's moves.
    expect(result.ok && result.rows.map(({ change }) => change)).toEqual([
      'link_ended',
      'repointed',
    ]);
    expect(await people(b)).toEqual([b.bystander, b.bystander]);
    // The loser was the main contact at both, so whoever they are now still is.
    const main = await asMigratorIn(b.tenant.id, (client) =>
      client.query<{ is_main: boolean }>(`SELECT is_main FROM ${TABLE}`),
    );
    expect(main.rows).toEqual([{ is_main: true }, { is_main: true }]);
    expect(await people(a)).toEqual([a.person, a.person, a.bystander].sort());
    // The place that went is not there to give back.
    const undo = await inApi(b, (tx) =>
      finderRepoint.restore(tx, {
        loserId: b.person,
        survivorId: b.bystander,
        kind: 'person',
        rows: result.ok ? result.rows : [],
      }),
    );
    expect(undo).toEqual({ ok: false, conflict: 'module_refused' });
  });

  it('gives the places back when a merge with somebody at no funder is undone', async () => {
    const survivorId = await asMigratorIn(a.tenant.id, (client) => addPerson(client, a.tenant));
    const parties = { loserId: a.person, survivorId, kind: 'person' as const };
    const before = await people(a);
    const merged = await inApi(a, (tx) => finderRepoint.repoint(tx, parties));
    expect(await people(a)).toEqual([survivorId, survivorId, a.bystander].sort());
    const rows = merged.ok ? merged.rows : [];
    expect(await inApi(a, (tx) => finderRepoint.restore(tx, { ...parties, rows }))).toEqual(merged);
    expect(await people(a)).toEqual(before);
  });
});

describe("finderRepoint, for a funder's organisation", { timeout: 60_000 }, () => {
  it('moves every funder that is one of two organisations, and gives them back', async () => {
    const { loserId, survivorId } = await asMigratorIn(a.tenant.id, async (client) => {
      const loser = await addOrganisation(client, a.tenant);
      for (const organisation_id of [loser, loser, null]) {
        await insertRow(client, 'finder.funder', {
          ...funderRow(a.tenant, a.member),
          organisation_id,
        });
      }
      return { loserId: loser, survivorId: await addOrganisation(client, a.tenant) };
    });
    const linked = (id: string) =>
      asMigratorIn(a.tenant.id, async (client) => {
        const { rowCount } = await client.query(
          'SELECT 1 FROM finder.funder WHERE organisation_id = $1',
          [id],
        );
        return rowCount;
      });
    const parties = { loserId, survivorId, kind: 'organisation' as const };
    const merged = await inApi(a, (tx) => finderRepoint.repoint(tx, parties));
    expect([await linked(loserId), await linked(survivorId)]).toEqual([0, 2]);
    const rows = merged.ok ? merged.rows : [];
    expect(await inApi(a, (tx) => finderRepoint.restore(tx, { ...parties, rows }))).toEqual(merged);
    expect([await linked(loserId), await linked(survivorId)]).toEqual([2, 0]);
  });
});

describe('finderErasure', { timeout: 60_000 }, () => {
  it('takes somebody off every funder once they are erased, and not before', async () => {
    expect(await inWorker(a, (tx) => finderErasure.erase(tx, [subject(a.person)]))).toEqual({
      [TABLE]: 0,
    });
    await asMigratorIn(a.tenant.id, (client) =>
      addErasureRequest(client, a.tenant, a.member, a.person),
    );
    const counts = await inWorker(a, async (tx) => {
      const target = await partyErasureTarget(tx, a.person);
      const subjects = target?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return finderErasure.erase(tx, subjects);
    });
    expect(counts).toEqual({ [TABLE]: 2 });
    expect(await people(a)).toEqual([a.bystander]);
  });
});
