// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A party merge over the re-points the compositions supply, against the test
// database as app_api, each call in its own tenant transaction. The composed
// list holds party's, grants', crm's, forms' and privacy's. The executor
// refuses to merge while another module holds party keys with no re-point, so
// the merges that move rows have stand-ins for assure and insight until assure
// has its own. A merge moves only the merged party's rows in its tenant.

import { registerRepoints, type RepointParty } from '@pixel-scientists/party/contracts';
import { createPartyMerges, type PartyRequest } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { noteRow } from '../../../../packages/db/test/crm/fixtures.ts';
import {
  addRepointRows,
  type PartyKey,
  type RepointRows,
} from '../../../../packages/db/test/party-repoint/fixtures.ts';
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

type Standing = 'assure' | 'insight';

/** A module's re-point that moves nothing, for a module with no re-point of its own yet. */
const standIn = (module: Standing): RepointParty<TenantTransaction> => ({
  module,
  repoint: () => Promise.resolve({ ok: true, rows: [] }),
  restore: () => Promise.resolve({ ok: false, conflict: 'module_refused' }),
});

const standIns = (['assure', 'insight'] as const).map(standIn);

interface Fixture {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly loser: string;
  readonly survivor: string;
  readonly note: string;
  readonly rows: RepointRows;
}

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

/** A tenant with a row of every party key, and a note about the person the grants rows name. */
async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  const rows = await addRepointRows(tenant);
  return asMigratorIn(tenant.id, async (client) => {
    const member = await addMember(client, tenant, ['programme_manager']);
    const loser = rows.keys[0]?.loser ?? '';
    const note = await insertRow(client, 'crm.interaction', noteRow(tenant, loser, member));
    return { tenant, member, loser, survivor: rows.survivor.person, note, rows };
  });
}

/** The party a key names now. */
const partyOf = async (fixture: Fixture, { table, column, id }: PartyKey) =>
  (
    await query<{ party: string }>(
      fixture,
      `SELECT ${column} AS party FROM ${table} WHERE id = $1`,
      [id],
    )
  )[0]?.party;

const key = (fixture: Fixture, table: string, column: string): PartyKey => {
  const found = fixture.rows.keys.find((item) => item.table === table && item.column === column);
  if (found === undefined) throw new Error(`The fixture has no ${table}.${column}.`);
  return found;
};

const query = <T extends object>(fixture: Fixture, sql: string, values: unknown[]) =>
  asMigratorIn(fixture.tenant.id, async (client) => (await client.query<T>(sql, values)).rows);

/** One merge in the fixture's tenant with `repoints`, and the audit events it wrote. */
function merge(
  fixture: Fixture,
  repoints: readonly RepointParty<TenantTransaction>[],
  ids: { loserId: string; survivorId: string; kind?: 'person' | 'organisation' } = {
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
    return { outcome: await executor.mergeParties(request, { kind: 'person', ...ids }), events };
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

describe('a merge over the composed re-points', { timeout: 120_000 }, () => {
  const composed = () => composedFor({}).repoints;

  it('is refused while assure has no re-point, and changes nothing', async () => {
    expect(composed().map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'crm',
      'forms',
      'privacy',
    ]);

    const { outcome } = await merge(a, composed());

    expect(outcome).toEqual({ merged: false, conflict: 'module_unregistered' });
    expect(await partyOf(a, key(a, 'grants.application', 'applicant_person_id'))).toBe(a.loser);
    const [row] = await query<{ party_id: string }>(
      a,
      'SELECT party_id FROM crm.interaction WHERE id = $1',
      [a.note],
    );
    expect(row?.party_id).toBe(a.loser);
  });

  it("moves the person's rows in crm, grants and privacy, marks the loser merged, and writes the merge's audit event", async () => {
    const { outcome, events } = await merge(a, [...composed(), ...standIns]);

    expect(outcome).toEqual({
      merged: true,
      counts: {
        grants: {
          'grants.application': 1,
          'grants.decision_email': 1,
          'grants.message_notification': 1,
          'grants.reminder_email': 1,
        },
        crm: { 'crm.interaction': 1 },
        privacy: { 'privacy.rights_request': 1 },
      },
    });
    for (const moved of [
      key(a, 'grants.application', 'applicant_person_id'),
      key(a, 'grants.decision_email', 'recipient_person_id'),
      key(a, 'grants.message_notification', 'recipient_person_id'),
      key(a, 'grants.reminder_email', 'recipient_person_id'),
      key(a, 'privacy.rights_request', 'subject_person_id'),
    ]) {
      expect(await partyOf(a, moved), moved.table).toBe(a.survivor);
    }
    const [note] = await query<{ party_id: string }>(
      a,
      'SELECT party_id FROM crm.interaction WHERE id = $1',
      [a.note],
    );
    expect(note?.party_id).toBe(a.survivor);
    const [loser] = await query<{ status: string; merged_into: string }>(
      a,
      'SELECT status, merged_into FROM party.party WHERE id = $1',
      [a.loser],
    );
    expect(loser).toEqual({ status: 'merged', merged_into: a.survivor });
    expect(events).toEqual([expect.objectContaining({ action: 'party.party.merged' })]);
  });

  it("leaves another person's and another organisation's rows where they are", async () => {
    // The merge above moved the released person; the form's respondent is another person.
    const respondent = key(a, 'forms.response', 'respondent_person_id');
    const organisation = key(a, 'grants.application', 'organisation_id');

    expect(await partyOf(a, respondent)).toBe(respondent.loser);
    expect(await partyOf(a, organisation)).toBe(organisation.loser);
    expect(await partyOf(a, key(a, 'grants.adjustment', 'organisation_id'))).toBe(
      key(a, 'grants.adjustment', 'organisation_id').loser,
    );
  });

  it("moves a respondent's forms rows and an organisation's grants rows in their own merges", async () => {
    const respondent = key(a, 'forms.response', 'respondent_person_id');
    const organisation = key(a, 'grants.application', 'organisation_id');

    const people = await merge(a, [...composed(), ...standIns], {
      loserId: respondent.loser,
      survivorId: a.survivor,
    });
    const organisations = await merge(a, [...composed(), ...standIns], {
      loserId: organisation.loser,
      survivorId: a.rows.survivor.organisation,
      kind: 'organisation',
    });

    expect(people.outcome).toEqual({
      merged: true,
      counts: { forms: { 'forms.response': 1 } },
    });
    expect(organisations.outcome).toEqual({
      merged: true,
      counts: { grants: { 'grants.application': 1, 'grants.adjustment': 1 } },
    });
    expect(await partyOf(a, respondent)).toBe(a.survivor);
    expect(await partyOf(a, organisation)).toBe(a.rows.survivor.organisation);
    expect(await partyOf(a, key(a, 'grants.adjustment', 'organisation_id'))).toBe(
      a.rows.survivor.organisation,
    );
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
    for (const held of b.rows.keys) {
      expect(await partyOf(b, held), held.table).toBe(held.loser);
    }
  });
});
