// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A party merge over the re-points the compositions supply, against the test
// database as app_api, each call in its own tenant transaction. The composed
// list holds party's, grants', crm's, assure's, forms', privacy's, engage's,
// connect's, field's and cases', which is every module that holds party keys, so a merge
// is not refused for want of a re-point. A merge moves only the merged party's rows in its tenant.

import {
  registerRepoints,
  type MergeOutcome,
  type RepointParty,
} from '@pixel-scientists/party/contracts';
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
let c: Fixture;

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

/** One unmerge in the fixture's tenant of what `merged` recorded, and the audit events it wrote. */
function unmerge(
  fixture: Fixture,
  repoints: readonly RepointParty<TenantTransaction>[],
  merged: MergeOutcome,
  ids: { loserId: string; survivorId: string; kind?: 'person' | 'organisation' },
) {
  if (!merged.merged) throw new Error('The merge was refused.');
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
    const outcome = await executor.unmergeParties(request, {
      kind: 'person',
      ...ids,
      mergedAt: new Date(),
      loserStatus: merged.loserStatus,
      rows: merged.rows,
    });
    return { outcome, events };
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
  [a, b, c] = await Promise.all([addFixture(), addFixture(), addFixture()]);
}, 120_000);

afterAll(async () => {
  await db.destroy();
});

describe('a merge over the composed re-points', { timeout: 120_000 }, () => {
  const composed = () => composedFor({}).repoints;

  it('is not refused for want of a re-point: every module holding party keys has one', () => {
    expect(composed().map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'governance',
      'crm',
      'assure',
      'forms',
      'privacy',
      'finance',
      'engage',
      'connect',
      'funds',
      'volunteers',
      'field',
      'passport',
      'people',
      'membership',
      'cases',
      'atlas',
      'finder',
      'dca',
      'fundraising',
    ]);
  });

  it("is refused without assure's re-point, and changes nothing", async () => {
    const { outcome } = await merge(
      a,
      composed().filter(({ module }) => module !== 'assure'),
    );

    expect(outcome).toEqual({ merged: false, conflict: 'module_unregistered' });
    expect(await partyOf(a, key(a, 'assure.visit_attendee', 'person_id'))).toBe(a.loser);
    expect(await partyOf(a, key(a, 'grants.application', 'applicant_person_id'))).toBe(a.loser);
  });

  it("moves the person's rows in crm, grants, assure and privacy, marks the loser merged, and writes the merge's audit event", async () => {
    const { outcome, events } = await merge(a, composed());

    expect(outcome).toMatchObject({
      merged: true,
      loserStatus: 'active',
      counts: {
        grants: {
          'grants.application': 1,
          'grants.decision_email': 1,
          'grants.message_notification': 1,
          'grants.reminder_email': 1,
        },
        crm: { 'crm.interaction': 1 },
        assure: { 'assure.visit_attendee': 1 },
        privacy: { 'privacy.rights_request': 1 },
      },
    });
    for (const moved of [
      key(a, 'grants.application', 'applicant_person_id'),
      key(a, 'grants.decision_email', 'recipient_person_id'),
      key(a, 'grants.message_notification', 'recipient_person_id'),
      key(a, 'grants.reminder_email', 'recipient_person_id'),
      key(a, 'assure.visit_attendee', 'person_id'),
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
    expect(await partyOf(a, key(a, 'assure.monitoring_visit', 'organisation_id'))).toBe(
      organisation.loser,
    );
    expect(await partyOf(a, key(a, 'grants.adjustment', 'organisation_id'))).toBe(
      key(a, 'grants.adjustment', 'organisation_id').loser,
    );
  });

  it("moves a respondent's forms rows and an organisation's grants and assure rows in their own merges", async () => {
    const respondent = key(a, 'forms.response', 'respondent_person_id');
    const organisation = key(a, 'grants.application', 'organisation_id');

    const people = await merge(a, composed(), {
      loserId: respondent.loser,
      survivorId: a.survivor,
    });
    const organisations = await merge(a, composed(), {
      loserId: organisation.loser,
      survivorId: a.rows.survivor.organisation,
      kind: 'organisation',
    });

    expect(people.outcome).toMatchObject({
      merged: true,
      counts: { forms: { 'forms.response': 1 } },
    });
    expect(organisations.outcome).toMatchObject({
      merged: true,
      counts: {
        // The organisation's application, and an individual's it hosts (#209).
        grants: { 'grants.application': 2, 'grants.adjustment': 1 },
        assure: { 'assure.monitoring_visit': 1 },
      },
    });
    expect(await partyOf(a, respondent)).toBe(a.survivor);
    expect(await partyOf(a, organisation)).toBe(a.rows.survivor.organisation);
    expect(await partyOf(a, key(a, 'assure.monitoring_visit', 'organisation_id'))).toBe(
      a.rows.survivor.organisation,
    );
    expect(await partyOf(a, key(a, 'grants.adjustment', 'organisation_id'))).toBe(
      a.rows.survivor.organisation,
    );
  });

  it("cannot reach another tenant's parties, and changes nothing there", async () => {
    await expect(
      merge(a, composed(), { loserId: b.loser, survivorId: b.survivor }),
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

describe('an unmerge over the composed re-points', { timeout: 120_000 }, () => {
  const composed = () => composedFor({}).repoints;
  const person = () => ({ loserId: c.loser, survivorId: c.survivor });

  it('is refused when a row the merge moved has changed since, and changes nothing', async () => {
    const { outcome: merged } = await merge(c, composed(), person());
    const moved = key(c, 'privacy.rights_request', 'subject_person_id');
    await query(c, 'UPDATE privacy.rights_request SET subject_person_id = $1 WHERE id = $2', [
      key(c, 'forms.response', 'respondent_person_id').loser,
      moved.id,
    ]);

    const { outcome } = await unmerge(c, composed(), merged, person());

    expect(outcome).toEqual({ unmerged: false, conflict: 'rows_changed' });
    expect(await partyOf(c, key(c, 'grants.application', 'applicant_person_id'))).toBe(c.survivor);
    const [loser] = await query<{ status: string }>(
      c,
      'SELECT status FROM party.party WHERE id = $1',
      [c.loser],
    );
    expect(loser?.status).toBe('merged');

    // Put it back where the merge left it, so the next test can undo the merge.
    await query(c, 'UPDATE privacy.rights_request SET subject_person_id = $1 WHERE id = $2', [
      c.survivor,
      moved.id,
    ]);
    const again = await unmerge(c, composed(), merged, person());
    expect(again.outcome).toMatchObject({ unmerged: true });
  });

  it("moves back every row a person's merge moved, makes the loser active and writes the unmerge's audit event", async () => {
    const { outcome: merged } = await merge(c, composed(), person());
    const { outcome, events } = await unmerge(c, composed(), merged, person());

    expect(outcome).toEqual({
      unmerged: true,
      counts: {
        grants: {
          'grants.agreement_signature': 1,
          'grants.application': 1,
          'grants.application_message': 1,
          'grants.application_partner': 1,
          'grants.decision_email': 1,
          'grants.fellowship_person': 1,
          'grants.message_address': 1,
          'grants.message_email': 1,
          'grants.message_email_party': 1,
          'grants.message_notification': 1,
          'grants.reminder_email': 1,
        },
        crm: { 'crm.interaction': 1 },
        assure: { 'assure.visit_attendee': 1 },
        privacy: { 'privacy.legal_hold': 1, 'privacy.rights_request': 1 },
      },
    });
    for (const back of [
      key(c, 'grants.application', 'applicant_person_id'),
      key(c, 'grants.decision_email', 'recipient_person_id'),
      key(c, 'grants.application_message', 'audience_person_id'),
      key(c, 'grants.message_address', 'person_id'),
      key(c, 'grants.message_email', 'person_id'),
      key(c, 'grants.agreement_signature', 'person_id'),
      key(c, 'grants.message_notification', 'recipient_person_id'),
      key(c, 'grants.reminder_email', 'recipient_person_id'),
      key(c, 'assure.visit_attendee', 'person_id'),
      key(c, 'privacy.rights_request', 'subject_person_id'),
    ]) {
      expect(await partyOf(c, back), back.table).toBe(c.loser);
    }
    const [loser] = await query<{ status: string; merged_into: string | null }>(
      c,
      'SELECT status, merged_into FROM party.party WHERE id = $1',
      [c.loser],
    );
    expect(loser).toEqual({ status: 'active', merged_into: null });
    expect(events).toEqual([expect.objectContaining({ action: 'party.party.unmerged' })]);
  });

  it("moves an organisation's applications, adjustments and visits back together", async () => {
    const organisation = key(c, 'grants.application', 'organisation_id');
    const ids = {
      loserId: organisation.loser,
      survivorId: c.rows.survivor.organisation,
      kind: 'organisation' as const,
    };
    const { outcome: merged } = await merge(c, composed(), ids);
    const { outcome } = await unmerge(c, composed(), merged, ids);

    expect(outcome).toEqual({
      unmerged: true,
      counts: {
        grants: {
          'grants.application': 2,
          'grants.adjustment': 1,
          'grants.application_partner': 1,
          'grants.round_invitation': 1,
          'grants.document_link': 1,
          'grants.historic_file': 1,
          'grants.fellowship': 1,
        },
        assure: { 'assure.monitoring_visit': 1 },
      },
    });
    expect(await partyOf(c, organisation)).toBe(organisation.loser);
    const hosted = key(c, 'grants.application', 'host_organisation_id');
    expect(await partyOf(c, hosted)).toBe(organisation.loser);
    expect(await partyOf(c, key(c, 'grants.adjustment', 'organisation_id'))).toBe(
      key(c, 'grants.adjustment', 'organisation_id').loser,
    );
    expect(await partyOf(c, key(c, 'assure.monitoring_visit', 'organisation_id'))).toBe(
      organisation.loser,
    );
  });
});
