// SPDX-License-Identifier: AGPL-3.0-or-later
//
// assure's part of a party merge against the test database, as app_api (the
// role the merge runs as), each call in its own tenant transaction: an
// organisation's visits and a person's attendances move to the survivor with
// nothing else changed, an attendance at a visit the survivor already attends
// stays, records of what happened keep the loser, a merge closes the open
// duplicate flags naming the loser, nothing of another tenant moves, and a
// restore always refuses.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addList,
  addVisit,
  matchRow,
  runRow,
  snapshotRow,
} from '../../../../packages/db/test/assure/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { assureRepoint, closeMergedFlags } from './party-repoint.ts';
import { currentRatings, readRatings } from './risk/store.ts';
import { matchPage, partyRuns } from './screening/store.ts';

type Client = Parameters<typeof addVisit>[0];

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly visit: string;
  readonly loserOrganisation: string;
  readonly survivorOrganisation: string;
  readonly snapshot: string;
  readonly run: string;
  readonly loserPerson: string;
  readonly survivorPerson: string;
  /** The loser's attendance at a visit only the loser attends. */
  readonly attendance: string;
  /** The loser's attendance at the visit the survivor also attends. */
  readonly sharedAttendance: string;
  readonly sharedVisit: string;
}

let db: ReturnType<typeof createDatabase<unknown>>;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const { member, organisation, visit } = await addVisit(client, tenant);
    const shared = await addVisit(client, tenant);
    const [loserPerson, survivorPerson] = [
      await addPerson(client, tenant),
      await addPerson(client, tenant),
    ];
    const attend = (visitId: string, person: string) =>
      insertRow(client, 'assure.visit_attendee', {
        tenant_id: tenant.id,
        visit_id: visitId,
        person_id: person,
      });
    const attendance = await attend(visit, loserPerson);
    const sharedAttendance = await attend(shared.visit, loserPerson);
    await attend(shared.visit, survivorPerson);
    return {
      tenant,
      member,
      visit,
      loserOrganisation: organisation,
      survivorOrganisation: await addOrganisation(client, tenant),
      snapshot: await insertRow(
        client,
        'assure.lookup_snapshot',
        snapshotRow(tenant, organisation),
      ),
      run: await insertRow(client, 'assure.screening_run', runRow(tenant, organisation)),
      loserPerson,
      survivorPerson,
      attendance,
      sharedAttendance,
      sharedVisit: shared.visit,
    };
  });
}

const read = <T extends object>(tenant: TestTenant, sql: string, values: unknown[]) =>
  asMigratorIn(tenant.id, async (client) => (await client.query<T>(sql, values)).rows);

const columnOf = async (tenant: TestTenant, table: string, column: string, id: string) =>
  (
    await read<{ value: string }>(tenant, `SELECT ${column} AS value FROM ${table} WHERE id = $1`, [
      id,
    ])
  )[0]?.value;

const repoint = (
  tenant: TestTenant,
  loserId: string,
  survivorId: string,
  kind: 'person' | 'organisation',
) =>
  withTenant(db, trustedTenantId(tenant.id), (tx) =>
    assureRepoint.repoint(tx, { loserId, survivorId, kind }),
  );

/** A flag between two parties, as migrator. */
const addFlag = (client: Client, fixture: Fixture, party: string, other: string) =>
  insertRow(client, 'assure.duplicate_flag', {
    tenant_id: fixture.tenant.id,
    id: randomUUID(),
    party_id: party,
    other_party_id: other,
    signal: 'similar_name',
    created_by: fixture.member,
    updated_by: fixture.member,
  });

beforeAll(() => {
  const { host, port, database, password } = databaseSettings('app_api', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
}, 120_000);

afterAll(async () => {
  await db.destroy();
});

describe('what a merge leaves readable', { timeout: 120_000 }, () => {
  it("shows the survivor's reader the loser's screening, confirmed match and rating", async () => {
    const fixture = await addFixture();
    const { tenant, loserOrganisation: loser, survivorOrganisation: survivor, run } = fixture;
    const match = await asMigratorIn(tenant.id, async (client) => {
      const list = await addList(client);
      const id = await insertRow(
        client,
        'assure.screening_match',
        matchRow(tenant, run, loser, list),
      );
      await insertRow(client, 'assure.match_decision', {
        tenant_id: tenant.id,
        match_id: id,
        outcome: 'confirmed',
        reason_code: 'identity_confirmed',
        decided_by: fixture.member,
      });
      await insertRow(client, 'assure.organisation_rating', {
        tenant_id: tenant.id,
        organisation_id: loser,
        rating: 'high',
        rated_by: fixture.member,
      });
      return id;
    });
    const seen = () =>
      withTenant(db, trustedTenantId(tenant.id), async (tx) => ({
        runs: (await partyRuns(tx, survivor, 10)).map(({ id }) => id),
        matches: (await matchPage(tx, { partyId: survivor }, null)).rows.map(({ id, status }) => ({
          id,
          status,
        })),
        ratings: (await readRatings(tx, survivor)).map(({ rating }) => rating),
        current: (await currentRatings(tx, [survivor])).get(survivor),
      }));
    expect(await seen()).toEqual({ runs: [], matches: [], ratings: [], current: undefined });
    await asMigratorIn(tenant.id, (client) =>
      client.query("UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1", [
        loser,
        survivor,
      ]),
    );
    expect(await seen()).toEqual({
      runs: [run],
      matches: [{ id: match, status: 'confirmed' }],
      ratings: ['high'],
      current: 'high',
    });
  });
});

describe('the assure re-point', { timeout: 120_000 }, () => {
  it("moves an organisation's visits and nothing else of the visit, and leaves its records on the loser", async () => {
    const fixture = await addFixture();
    const columns = 'findings, follow_ups, visited_on, recorded_by';
    const before = await read(
      fixture.tenant,
      `SELECT ${columns} FROM assure.monitoring_visit WHERE id = $1`,
      [fixture.visit],
    );

    const result = await repoint(
      fixture.tenant,
      fixture.loserOrganisation,
      fixture.survivorOrganisation,
      'organisation',
    );

    expect(result).toEqual({
      ok: true,
      rows: [{ table: 'assure.monitoring_visit', rowId: fixture.visit, change: 'repointed' }],
    });
    expect(
      await columnOf(fixture.tenant, 'assure.monitoring_visit', 'organisation_id', fixture.visit),
    ).toBe(fixture.survivorOrganisation);
    expect(
      await read(fixture.tenant, `SELECT ${columns} FROM assure.monitoring_visit WHERE id = $1`, [
        fixture.visit,
      ]),
    ).toEqual(before);
    expect(
      await columnOf(fixture.tenant, 'assure.lookup_snapshot', 'organisation_id', fixture.snapshot),
    ).toBe(fixture.loserOrganisation);
    expect(await columnOf(fixture.tenant, 'assure.screening_run', 'party_id', fixture.run)).toBe(
      fixture.loserOrganisation,
    );
  });

  it("moves a person's attendances, but not one at a visit the survivor already attends", async () => {
    const fixture = await addFixture();

    const result = await repoint(
      fixture.tenant,
      fixture.loserPerson,
      fixture.survivorPerson,
      'person',
    );

    expect(result).toEqual({
      ok: true,
      rows: [{ table: 'assure.visit_attendee', rowId: fixture.attendance, change: 'repointed' }],
    });
    expect(
      await columnOf(fixture.tenant, 'assure.visit_attendee', 'person_id', fixture.attendance),
    ).toBe(fixture.survivorPerson);
    expect(
      await columnOf(
        fixture.tenant,
        'assure.visit_attendee',
        'person_id',
        fixture.sharedAttendance,
      ),
    ).toBe(fixture.loserPerson);
  });

  it("moves nothing for a party that has no visits, and an organisation merge never touches a person's attendances", async () => {
    const fixture = await addFixture();

    expect(
      await repoint(
        fixture.tenant,
        fixture.survivorOrganisation,
        fixture.loserOrganisation,
        'organisation',
      ),
    ).toEqual({ ok: true, rows: [] });
    expect(
      await repoint(fixture.tenant, fixture.loserPerson, fixture.loserOrganisation, 'organisation'),
    ).toEqual({ ok: true, rows: [] });
    expect(
      await columnOf(fixture.tenant, 'assure.visit_attendee', 'person_id', fixture.attendance),
    ).toBe(fixture.loserPerson);
  });

  it("changes nothing in another tenant, and refuses a survivor from another tenant's parties", async () => {
    const [a, b] = await Promise.all([addFixture(), addFixture()]);

    const none = await repoint(
      a.tenant,
      b.loserOrganisation,
      a.survivorOrganisation,
      'organisation',
    );
    await expect(
      repoint(a.tenant, a.loserOrganisation, b.survivorOrganisation, 'organisation'),
    ).rejects.toThrow();

    expect(none).toEqual({ ok: true, rows: [] });
    expect(await columnOf(b.tenant, 'assure.monitoring_visit', 'organisation_id', b.visit)).toBe(
      b.loserOrganisation,
    );
    expect(await columnOf(a.tenant, 'assure.monitoring_visit', 'organisation_id', a.visit)).toBe(
      a.loserOrganisation,
    );
    expect(
      await withTenant(db, trustedTenantId(a.tenant.id), (tx) =>
        closeMergedFlags(tx, b.loserOrganisation, a.member),
      ),
    ).toEqual([]);
  });

  it('refuses to restore a row of a table it never moves', async () => {
    const fixture = await addFixture();

    const result = await withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
      assureRepoint.restore(tx, {
        loserId: fixture.loserPerson,
        survivorId: fixture.survivorPerson,
        kind: 'person',
        rows: [
          {
            table: 'crm.interaction',
            rowId: '00000000-0000-4000-8000-000000000001',
            change: 'repointed',
          },
        ],
      }),
    );

    expect(result).toEqual({ ok: false, conflict: 'module_refused' });
  });
});

describe('closing the flags of a merged party', { timeout: 120_000 }, () => {
  it('closes every open flag naming the loser as merged by the member, and leaves other flags and earlier dismissals', async () => {
    const fixture = await addFixture();
    const { loserOrganisation: loser, survivorOrganisation: survivor } = fixture;
    const flags = await asMigratorIn(fixture.tenant.id, async (client) => {
      const third = await addOrganisation(client, fixture.tenant);
      const fourth = await addOrganisation(client, fixture.tenant);
      const ids = {
        pair: await addFlag(client, fixture, loser, survivor),
        other: await addFlag(client, fixture, third, loser),
        unrelated: await addFlag(client, fixture, survivor, third),
        dismissed: await addFlag(client, fixture, loser, fourth),
      };
      await client.query(
        "UPDATE assure.duplicate_flag SET dismiss_reason = 'duplicate_allowed', dismissed_by = $2, updated_by = $2 WHERE id = $1",
        [ids.dismissed, fixture.member],
      );
      return ids;
    });

    const closed = await withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
      closeMergedFlags(tx, loser, fixture.member),
    );
    const again = await withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
      closeMergedFlags(tx, loser, fixture.member),
    );

    expect([...closed].sort()).toEqual([flags.pair, flags.other].sort());
    expect(again).toEqual([]);
    const state = await read<{
      id: string;
      dismiss_reason: string | null;
      dismissed_by: string | null;
    }>(
      fixture.tenant,
      'SELECT id, dismiss_reason, dismissed_by FROM assure.duplicate_flag WHERE id = ANY($1)',
      [Object.values(flags)],
    );
    const byId = new Map(state.map((row) => [row.id, row]));
    for (const id of [flags.pair, flags.other]) {
      expect(byId.get(id), id).toMatchObject({
        dismiss_reason: 'merged',
        dismissed_by: fixture.member,
      });
    }
    expect(byId.get(flags.unrelated)).toMatchObject({ dismiss_reason: null, dismissed_by: null });
    expect(byId.get(flags.dismissed)).toMatchObject({ dismiss_reason: 'duplicate_allowed' });
  });
});
