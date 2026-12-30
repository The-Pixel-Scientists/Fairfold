// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A fund's donor and what they said about awards, against the test database,
// when their record changes. A merge, as app_api, moves the loser's funds
// and views to the survivor, and an unmerge gives them back. Erasure, as
// app_worker after the party is erased, empties the words and keeps their
// answers and the fund. Subject access is tested in
// subject-data.integration.test.ts.

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import { addFund, addStaff, donorViewRow } from '../../../../packages/db/test/funds/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { fundsErasure } from './erasure.ts';
import { fundsRepoint } from './repoint.ts';

/** Someone's fund, their view on an award from it, and one that was taken out. */
interface Given {
  readonly person: string;
  readonly fund: string;
  readonly view: string;
  readonly taken: string;
}

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly donor: Given;
  /** Gave the same. Their record never changes. */
  readonly bystander: Given;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;

function connect(role: 'app_api' | 'app_worker'): Database {
  const { host, port, database, password } = databaseSettings(role, 2);
  return role === 'app_api'
    ? createDatabase<unknown>({
        host,
        port,
        database,
        password,
        role: 'app_api',
        maxConnections: 2,
        applicationName: 'tps-db-tests',
      })
    : createDatabase<unknown>({
        host,
        port,
        database,
        password,
        role: 'app_worker',
        maxConnections: 2,
        applicationName: 'tps-db-tests',
      });
}

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  const { id: member } = await addStaff(tenant);
  return asMigratorIn(tenant.id, async (client) => {
    const add = async (): Promise<Given> => {
      const person = await addPerson(client, tenant);
      const fund = await addFund(client, tenant, member, { donor_party_id: person });
      const say = () =>
        insertRow(
          client,
          'funds.donor_view',
          donorViewRow(tenant, member, { fund, donor: person }, { note: 'Synthetic words.' }),
        );
      const [view, taken] = [await say(), await say()];
      await client.query(
        'UPDATE funds.donor_view SET removed_at = now(), removed_by = created_by WHERE id = $1',
        [taken],
      );
      return { person, fund, view, taken };
    };
    return { tenant, member, donor: await add(), bystander: await add() };
  });
}

const inTenant = <T>(database: Database, { tenant }: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(database, trustedTenantId(tenant.id), work);

const stored = ({ tenant }: Fixture, table: 'funds.fund' | 'funds.donor_view') =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown> & { id: string }>(
      `SELECT * FROM ${table}`,
    );
    return new Map(rows.map((row) => [row.id, row]));
  });

/** Everything stored about what someone gave. */
async function rowsOf(fixture: Fixture, { fund, view, taken }: Given) {
  const [funds, views] = [
    await stored(fixture, 'funds.fund'),
    await stored(fixture, 'funds.donor_view'),
  ];
  return [funds.get(fund), views.get(view), views.get(taken)];
}

beforeAll(() => {
  worker = connect('app_worker');
  api = connect('app_api');
});

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('fundsRepoint', { timeout: 60_000 }, () => {
  /** A merge of the donor into someone who has a fund and a view already. */
  async function merged() {
    const fixture = await addFixture();
    const { donor, bystander } = fixture;
    const parties = {
      loserId: donor.person,
      survivorId: bystander.person,
      kind: 'person' as const,
    };
    const before = [await rowsOf(fixture, donor), await rowsOf(fixture, bystander)];
    const moved = await inTenant(api, fixture, (tx) => fundsRepoint.repoint(tx, parties));
    if (!moved.ok) throw new Error('The merge was refused.');
    return { fixture, parties, before, rows: moved.rows };
  }

  const donors = async (fixture: Fixture, given: Given) =>
    (await rowsOf(fixture, given)).map((row) => row?.['donor_party_id']);

  it("moves the loser's fund and views, one taken out too, and an unmerge gives them back", async () => {
    const { fixture, parties, before, rows } = await merged();
    const { donor, bystander } = fixture;
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        { table: 'funds.fund', rowId: donor.fund, change: 'repointed' },
        { table: 'funds.donor_view', rowId: donor.view, change: 'repointed' },
        { table: 'funds.donor_view', rowId: donor.taken, change: 'repointed' },
      ]),
    );
    const survivor = [bystander.person, bystander.person, bystander.person];
    expect(await donors(fixture, donor)).toEqual(survivor);
    expect(await donors(fixture, bystander)).toEqual(survivor);

    expect(
      await inTenant(api, fixture, (tx) => fundsRepoint.restore(tx, { ...parties, rows })),
    ).toMatchObject({ ok: true });
    // Only a fund says when it last changed.
    const untimed = (given: Awaited<ReturnType<typeof rowsOf>>) =>
      given.map((row) => ({ ...row, updated_at: null }));
    expect(untimed(await rowsOf(fixture, donor))).toEqual(untimed(before[0] ?? []));
    // What the survivor had of their own stays theirs.
    expect(await rowsOf(fixture, bystander)).toEqual(before[1]);
  });

  it('refuses to unmerge once a fund it moved has another donor', async () => {
    const { fixture, parties, rows } = await merged();
    await asMigratorIn(fixture.tenant.id, (client) =>
      client.query('UPDATE funds.fund SET donor_party_id = NULL WHERE id = $1', [
        fixture.donor.fund,
      ]),
    );
    expect(
      await inTenant(api, fixture, (tx) => fundsRepoint.restore(tx, { ...parties, rows })),
    ).toMatchObject({ ok: false });
  });
});

describe('fundsErasure', { timeout: 60_000 }, () => {
  it('empties what a donor said once they are erased, and never before', async () => {
    const fixture = await addFixture();
    const { tenant, member, donor, bystander } = fixture;
    const subject = {
      partyId: donor.person,
      givenName: null,
      familyName: null,
      email: null,
      accountId: null,
    };
    const again = () => inTenant(worker, fixture, (tx) => fundsErasure.erase(tx, [subject]));
    expect(await again()).toEqual({ 'funds.donor_view': 0 });
    const [fund, view, taken] = await rowsOf(fixture, donor);
    const theirs = await rowsOf(fixture, bystander);
    expect([view?.['note'], taken?.['note']]).toEqual(['Synthetic words.', 'Synthetic words.']);

    await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, member, donor.person),
    );
    const counts = await inTenant(worker, fixture, async (tx) => {
      const subjects = (await partyErasureTarget(tx, donor.person))?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return fundsErasure.erase(tx, subjects);
    });
    expect(counts).toEqual({ 'funds.donor_view': 2 });
    // The fund, the answers, and when one was taken out are all as they were.
    expect(await rowsOf(fixture, donor)).toEqual([
      fund,
      { ...view, note: '' },
      { ...taken, note: '' },
    ]);
    expect(await rowsOf(fixture, bystander)).toEqual(theirs);
    expect(await again()).toEqual({ 'funds.donor_view': 0 });
  });
});
