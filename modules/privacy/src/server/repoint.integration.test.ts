// SPDX-License-Identifier: AGPL-3.0-or-later
//
// privacy's part of a party merge against the test database, as app_api (the
// role the merge runs as), each call in its own tenant transaction: the
// requests and holds that name the loser move to the survivor with nothing else about
// them changed, an organisation merge moves nothing, nothing of another
// tenant moves, and a restore moves back what it moved and nothing else.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  addPrivacyParts,
  holdRow,
  type PrivacyParts,
} from '../../../../packages/db/test/privacy/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { privacyRepoint } from './repoint.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly parts: PrivacyParts;
  readonly survivor: string;
  readonly hold: string;
}

let db: ReturnType<typeof createDatabase<unknown>>;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addPrivacyParts(client, tenant);
    return {
      tenant,
      parts,
      survivor: await addPerson(client, tenant),
      hold: await insertRow(
        client,
        'privacy.legal_hold',
        holdRow(tenant, parts.person, parts.member),
      ),
    };
  });
}

const repoint = (
  fixture: Fixture,
  loserId: string,
  survivorId: string,
  kind: 'person' | 'organisation' = 'person',
) =>
  withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
    privacyRepoint.repoint(tx, { loserId, survivorId, kind }),
  );

const request = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query(
      `SELECT subject_person_id, kind, clock_state, identity_check, received_on, due_on, summary
         FROM privacy.rights_request WHERE id = $1`,
      [fixture.parts.request],
    );
    return rows[0] as Record<string, unknown>;
  });

const heldPerson = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ person_id: string }>(
      'SELECT person_id FROM privacy.legal_hold WHERE id = $1',
      [fixture.hold],
    );
    return rows[0]?.person_id;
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

describe('the privacy re-point', { timeout: 120_000 }, () => {
  it("moves the loser's requests and holds to the survivor and changes nothing else about them", async () => {
    const fixture = await addFixture();
    const before = await request(fixture);

    const result = await repoint(fixture, fixture.parts.person, fixture.survivor);

    expect(result).toEqual({
      ok: true,
      rows: [
        { table: 'privacy.rights_request', rowId: fixture.parts.request, change: 'repointed' },
        { table: 'privacy.legal_hold', rowId: fixture.hold, change: 'repointed' },
      ],
    });
    expect(await request(fixture)).toEqual({ ...before, subject_person_id: fixture.survivor });
    expect(await heldPerson(fixture)).toBe(fixture.survivor);

    // An unmerge moves both back, and refuses once either no longer names the survivor.
    const restore = () =>
      withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
        privacyRepoint.restore(tx, {
          loserId: fixture.parts.person,
          survivorId: fixture.survivor,
          kind: 'person',
          rows: result.ok ? result.rows : [],
        }),
      );
    expect(await restore()).toMatchObject({ ok: true });
    expect(await request(fixture)).toEqual(before);
    expect(await heldPerson(fixture)).toBe(fixture.parts.person);
    expect(await restore()).toEqual({ ok: false, conflict: 'rows_changed' });
  });

  it('moves nothing in an organisation merge', async () => {
    const fixture = await addFixture();

    const result = await repoint(fixture, fixture.parts.person, fixture.survivor, 'organisation');

    expect(result).toEqual({ ok: true, rows: [] });
    expect((await request(fixture)).subject_person_id).toBe(fixture.parts.person);
  });

  it("moves nothing of another tenant's, whatever party it is given", async () => {
    const [mine, theirs] = await Promise.all([addFixture(), addFixture()]);

    const result = await repoint(mine, theirs.parts.person, mine.survivor);

    expect(result).toEqual({ ok: true, rows: [] });
    expect((await request(theirs)).subject_person_id).toBe(theirs.parts.person);
  });

  it('refuses to restore a row of a table it never moves', async () => {
    const fixture = await addFixture();

    const result = await withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
      privacyRepoint.restore(tx, {
        loserId: fixture.parts.person,
        survivorId: fixture.survivor,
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
