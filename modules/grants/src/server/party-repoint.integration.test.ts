// SPDX-License-Identifier: AGPL-3.0-or-later
//
// grants' part of a party merge against the test database, as app_api (the
// role the merge runs as): a person's keys and an organisation's keys move to
// the survivor and nothing else about a row changes, a conflict is refused
// before any row is written, a move reaches only its own tenant, and a
// restore always refuses. Each call is its own tenant transaction.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addApplication,
  applicationRow,
  submit,
} from '../../../../packages/db/test/grants/application-fixtures.ts';
import {
  adjustmentRow,
  EXTENSION,
} from '../../../../packages/db/test/grants-adjustments/fixtures.ts';
import {
  addRepointRows,
  type PartyKey,
  type RepointRows,
} from '../../../../packages/db/test/party-repoint/fixtures.ts';
import { addOrganisation } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { grantsRepointConflicts, grantsRepointCountsSchema } from '../contracts/index.ts';
import { grantsRepoint } from './party-repoint.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly rows: RepointRows;
}

type Kind = 'person' | 'organisation';

let db: ReturnType<typeof createDatabase<unknown>>;

const addFixture = async (): Promise<Fixture> => {
  const tenant = await createTestTenant();
  return { tenant, rows: await addRepointRows(tenant) };
};

const key = (fixture: Fixture, table: string, column: string): PartyKey => {
  const found = fixture.rows.keys.find((item) => item.table === table && item.column === column);
  if (found === undefined) throw new Error(`The fixture has no ${table}.${column}.`);
  return found;
};

const repoint = (tenant: TestTenant, loserId: string, survivorId: string, kind: Kind) =>
  withTenant(db, trustedTenantId(tenant.id), (tx) =>
    grantsRepoint.repoint(tx, { loserId, survivorId, kind }),
  );

const read = <T extends object>(tenant: TestTenant, sql: string, values: unknown[]) =>
  asMigratorIn(tenant.id, async (client) => (await client.query<T>(sql, values)).rows);

/** The party a key column names now, as migrator. */
const partyOf = async (tenant: TestTenant, { table, column, id }: PartyKey) =>
  (
    await read<{ party: string }>(tenant, `SELECT ${column} AS party FROM ${table} WHERE id = $1`, [
      id,
    ])
  )[0]?.party;

/** An application with an extension adjustment, on parts of its own. */
const addExtension = (tenant: TestTenant) =>
  asMigratorIn(tenant.id, async (client) => {
    const draft = await addApplication(client, tenant);
    const adjustment = await insertRow(
      client,
      'grants.adjustment',
      adjustmentRow(tenant, draft.parts, { ...EXTENSION, application_id: draft.id }),
    );
    return { application: draft.id, adjustment, organisation: draft.parts.organisation };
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

describe('the grants re-point of a person', { timeout: 120_000 }, () => {
  it("moves the person's applications, emails, notifications and reminders, and nothing else of theirs", async () => {
    const fixture = await addFixture();
    const applicant = key(fixture, 'grants.application', 'applicant_person_id');
    const organisation = key(fixture, 'grants.application', 'organisation_id');
    const email = key(fixture, 'grants.decision_email', 'recipient_person_id');
    const columns = 'status, attempts, last_attempt_at, sent_at';
    const emailBefore = await read(
      fixture.tenant,
      `SELECT ${columns} FROM grants.decision_email WHERE id = $1`,
      [email.id],
    );
    const applicationColumns = 'status, answers, submitted_at, stage_id';
    const applicationBefore = await read(
      fixture.tenant,
      `SELECT ${applicationColumns} FROM grants.application WHERE id = $1`,
      [applicant.id],
    );

    const result = await repoint(
      fixture.tenant,
      applicant.loser,
      fixture.rows.survivor.person,
      'person',
    );

    if (!result.ok) throw new Error('The re-point was refused.');
    expect(result.rows.every(({ change }) => change === 'repointed')).toBe(true);
    expect(result.rows.map(({ table }) => table).sort()).toEqual([
      'grants.agreement_signature',
      'grants.application',
      'grants.application_message',
      'grants.application_partner',
      'grants.decision_email',
      'grants.fellowship_person',
      'grants.message_address',
      'grants.message_email',
      'grants.message_email_party',
      'grants.message_notification',
      'grants.reminder_email',
    ]);
    const counts = Object.fromEntries(result.rows.map(({ table }) => [table, 1]));
    expect(grantsRepointCountsSchema.safeParse(counts).success).toBe(true);
    for (const moved of [
      applicant,
      email,
      key(fixture, 'grants.application_message', 'audience_person_id'),
      key(fixture, 'grants.message_address', 'person_id'),
      key(fixture, 'grants.message_email', 'person_id'),
      key(fixture, 'grants.agreement_signature', 'person_id'),
      key(fixture, 'grants.message_notification', 'recipient_person_id'),
      key(fixture, 'grants.reminder_email', 'recipient_person_id'),
      key(fixture, 'grants.application_partner', 'person_id'),
      key(fixture, 'grants.fellowship_person', 'person_id'),
    ]) {
      expect(await partyOf(fixture.tenant, moved), moved.table).toBe(fixture.rows.survivor.person);
    }
    expect(await partyOf(fixture.tenant, organisation)).toBe(organisation.loser);
    expect(
      await read(fixture.tenant, `SELECT ${columns} FROM grants.decision_email WHERE id = $1`, [
        email.id,
      ]),
    ).toEqual(emailBefore);
    expect(
      await read(
        fixture.tenant,
        `SELECT ${applicationColumns} FROM grants.application WHERE id = $1`,
        [applicant.id],
      ),
    ).toEqual(applicationBefore);
  });
});

describe('the grants re-point of an organisation', { timeout: 120_000 }, () => {
  it("moves the organisation's applications and adjustments, and an extension with its application", async () => {
    const fixture = await addFixture();
    const application = key(fixture, 'grants.application', 'organisation_id');
    const adjustment = key(fixture, 'grants.adjustment', 'organisation_id');
    const extension = await addExtension(fixture.tenant);
    const { survivor } = fixture.rows;

    const first = await repoint(
      fixture.tenant,
      application.loser,
      survivor.organisation,
      'organisation',
    );
    const second = await repoint(
      fixture.tenant,
      extension.organisation,
      survivor.organisation,
      'organisation',
    );

    // The released application and the draft with the extension are in different rounds.
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    // The organisation's own application, and an individual's it hosts (#209).
    expect(first.rows.map(({ table }) => table).sort()).toEqual([
      'grants.adjustment',
      'grants.application',
      'grants.application',
      'grants.application_partner',
      'grants.document_link',
      'grants.fellowship',
      'grants.historic_file',
      'grants.round_invitation',
    ]);
    expect(second.rows).toEqual([
      { table: 'grants.application', rowId: extension.application, change: 'repointed' },
      { table: 'grants.adjustment', rowId: extension.adjustment, change: 'repointed' },
    ]);
    expect(await partyOf(fixture.tenant, application)).toBe(survivor.organisation);
    expect(await partyOf(fixture.tenant, adjustment)).toBe(survivor.organisation);
    expect(
      await partyOf(fixture.tenant, key(fixture, 'grants.application_partner', 'organisation_id')),
    ).toBe(survivor.organisation);
    expect(
      await partyOf(fixture.tenant, key(fixture, 'grants.fellowship', 'host_organisation_id')),
    ).toBe(survivor.organisation);
    expect(
      await partyOf(fixture.tenant, key(fixture, 'grants.round_invitation', 'organisation_id')),
    ).toBe(survivor.organisation);
    expect(
      await partyOf(fixture.tenant, key(fixture, 'grants.application', 'applicant_person_id')),
    ).toBe(key(fixture, 'grants.application', 'applicant_person_id').loser);
  });

  it('refuses when both hold a live application in one round, and writes nothing', async () => {
    const tenant = await createTestTenant();
    const { loser, survivor, round } = await asMigratorIn(tenant.id, async (client) => {
      const first = await addApplication(client, tenant);
      const other = await addOrganisation(client, tenant);
      await insertRow(
        client,
        'grants.application',
        applicationRow(tenant, first.parts, { organisation_id: other }),
      );
      return { loser: first.parts.organisation, survivor: other, round: first.parts.round };
    });

    const result = await repoint(tenant, loser, survivor, 'organisation');

    expect(result).toEqual({ ok: false, conflict: grantsRepointConflicts.liveApplicationInRound });
    const held = await read<{ organisation_id: string }>(
      tenant,
      'SELECT organisation_id FROM grants.application WHERE round_id = $1',
      [round],
    );
    expect(held.map((row) => row.organisation_id).sort()).toEqual([loser, survivor].sort());
  });

  it('refuses an application that holds an organisation snapshot, and writes nothing', async () => {
    const tenant = await createTestTenant();
    const survivor = await asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant));
    const { application, organisation } = await asMigratorIn(tenant.id, async (client) => {
      const draft = await addApplication(client, tenant);
      await submit(client, draft.id, draft.parts.stages[0]);
      const snapshot = await insertRow(client, 'party.organisation_snapshot', {
        tenant_id: tenant.id,
        organisation_id: draft.parts.organisation,
        taken_by: draft.parts.member,
      });
      await client.query(
        'UPDATE grants.application SET organisation_snapshot_id = $2 WHERE id = $1',
        [draft.id, snapshot],
      );
      return { application: draft.id, organisation: draft.parts.organisation };
    });

    const result = await repoint(tenant, organisation, survivor, 'organisation');

    expect(result).toEqual({
      ok: false,
      conflict: grantsRepointConflicts.submittedApplicationSnapshot,
    });
    expect(
      await read(tenant, 'SELECT organisation_id FROM grants.application WHERE id = $1', [
        application,
      ]),
    ).toEqual([{ organisation_id: organisation }]);
  });
});

describe('the grants re-point across tenants and on restore', { timeout: 120_000 }, () => {
  it("moves nothing of another tenant's, whatever party it is given", async () => {
    const [mine, theirs] = await Promise.all([addFixture(), addFixture()]);
    const person = key(theirs, 'grants.application', 'applicant_person_id');
    const organisation = key(theirs, 'grants.application', 'organisation_id');

    const asPerson = await repoint(mine.tenant, person.loser, mine.rows.survivor.person, 'person');
    const asOrganisation = await repoint(
      mine.tenant,
      organisation.loser,
      mine.rows.survivor.organisation,
      'organisation',
    );

    expect(asPerson).toEqual({ ok: true, rows: [] });
    expect(asOrganisation).toEqual({ ok: true, rows: [] });
    expect(await partyOf(theirs.tenant, person)).toBe(person.loser);
    expect(await partyOf(theirs.tenant, organisation)).toBe(organisation.loser);
  });

  it.each([
    ['grants.application_partner', 'organisation_id'],
    ['grants.document_link', 'organisation_id'],
    ['grants.fellowship', 'host_organisation_id'],
    ['grants.historic_file', 'organisation_id'],
    ['grants.round_invitation', 'organisation_id'],
  ])('gives back a merge that moved only %s', async (table, column) => {
    const { tenant, rows } = await addFixture();
    const moved = key({ tenant, rows }, table, column);
    const parties = {
      loserId: moved.loser,
      survivorId: rows.survivor.organisation,
      kind: 'organisation' as const,
    };
    const whole = await repoint(tenant, parties.loserId, parties.survivorId, 'organisation');
    const only = (whole.ok ? whole.rows : []).filter((row) => row.table === table);
    expect(only).toHaveLength(1);

    const undone = await withTenant(db, trustedTenantId(tenant.id), (tx) =>
      grantsRepoint.restore(tx, { ...parties, rows: only }),
    );

    expect(undone).toEqual({ ok: true, rows: only });
    expect(await partyOf(tenant, moved)).toBe(parties.loserId);
  });

  it('refuses to restore a row of a table it never moves', async () => {
    const tenant = await createTestTenant();

    const result = await withTenant(db, trustedTenantId(tenant.id), (tx) =>
      grantsRepoint.restore(tx, {
        loserId: tenant.id,
        survivorId: tenant.id,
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
