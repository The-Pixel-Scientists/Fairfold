// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A party merge over the re-points the compositions supply, against the test
// database as app_api, each call in its own tenant transaction. The composed
// list holds party's and crm's. The executor refuses to merge while another
// module holds party keys with no re-point, so the merge that moves rows has
// stand-ins for grants, assure, forms, privacy and insight until their own
// re-points exist (the schema gives app_api no write on their party columns).

import { registerRepoints, type RepointParty } from '@pixel-scientists/party/contracts';
import { createPartyMerges, type PartyRequest } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { noteRow } from '../../../../packages/db/test/crm/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { TenantTransaction } from '../database.ts';
import { composedFor } from '../modules.ts';

const notFound = () => new Error('Not found');

type Standing = 'grants' | 'assure' | 'forms' | 'privacy' | 'insight';

/** A module's re-point that moves nothing, for a module with no re-point of its own yet. */
const standIn = (module: Standing): RepointParty<TenantTransaction> => ({
  module,
  repoint: () => Promise.resolve({ ok: true, rows: [] }),
  restore: () => Promise.resolve({ ok: false, conflict: 'module_refused' }),
});

const standIns = (['grants', 'assure', 'forms', 'privacy', 'insight'] as const).map(standIn);

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly loser: string;
  readonly survivor: string;
  readonly note: string;
}

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const member = await addMember(client, tenant, ['programme_manager']);
    const loser = await addPerson(client, tenant);
    const survivor = await addPerson(client, tenant);
    const note = await insertRow(client, 'crm.interaction', noteRow(tenant, loser, member));
    return { tenant, member, loser, survivor, note };
  });
}

const query = <T extends object>(fixture: Fixture, sql: string, values: unknown[]) =>
  asMigratorIn(fixture.tenant.id, async (client) => (await client.query<T>(sql, values)).rows);

/** One merge in the fixture's tenant with `repoints`, and the audit events it wrote. */
function merge(
  fixture: Fixture,
  repoints: readonly RepointParty<TenantTransaction>[],
  ids: { loserId: string; survivorId: string } = {
    loserId: fixture.loser,
    survivorId: fixture.survivor,
  },
) {
  const events: unknown[] = [];
  return withTenant(db, trustedTenantId(fixture.tenant.id), async (tx) => {
    const request = {
      tx,
      audit: {
        record: (event: unknown) => Promise.resolve(void events.push(event)),
        read: (event: unknown) => Promise.resolve(void events.push(event)),
      },
      membership: { id: fixture.member },
    } satisfies PartyRequest;
    const executor = createPartyMerges({ repoints: registerRepoints(repoints), notFound });
    return { outcome: await executor.mergeParties(request, { ...ids, kind: 'person' }), events };
  });
}

beforeAll(async () => {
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
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 120_000);

afterAll(async () => {
  await db.destroy();
});

describe('a merge over the composed re-points', { timeout: 60_000 }, () => {
  const composed = () => composedFor({}).repoints;

  it('is refused while a module that holds party keys has no re-point, and changes nothing', async () => {
    expect(composed().map(({ module }) => module)).toEqual(['party', 'crm']);

    const { outcome } = await merge(a, composed());

    expect(outcome).toEqual({ merged: false, conflict: 'module_unregistered' });
    const [row] = await query<{ party_id: string }>(
      a,
      'SELECT party_id FROM crm.interaction WHERE id = $1',
      [a.note],
    );
    expect(row?.party_id).toBe(a.loser);
  });

  it("moves crm's rows to the survivor, marks the loser merged, and writes the merge's audit event", async () => {
    const { outcome, events } = await merge(a, [...composed(), ...standIns]);

    expect(outcome).toEqual({ merged: true, counts: { crm: { 'crm.interaction': 1 } } });
    const [moved] = await query<{ party_id: string }>(
      a,
      'SELECT party_id FROM crm.interaction WHERE id = $1',
      [a.note],
    );
    expect(moved?.party_id).toBe(a.survivor);
    const [loser] = await query<{ status: string; merged_into: string }>(
      a,
      'SELECT status, merged_into FROM party.party WHERE id = $1',
      [a.loser],
    );
    expect(loser).toEqual({ status: 'merged', merged_into: a.survivor });
    expect(events).toEqual([expect.objectContaining({ action: 'party.party.merged' })]);
  });

  it("cannot reach another tenant's parties, and changes nothing there", async () => {
    await expect(
      merge(a, [...composed(), ...standIns], { loserId: b.loser, survivorId: b.survivor }),
    ).rejects.toThrow('Not found');

    const [row] = await query<{ party_id: string }>(
      b,
      'SELECT party_id FROM crm.interaction WHERE id = $1',
      [b.note],
    );
    expect(row?.party_id).toBe(b.loser);
  });
});
