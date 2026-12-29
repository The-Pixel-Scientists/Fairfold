// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long Due Diligence's records are kept (migration 0495, ADR 0031):
// app.apply_retention('due_diligence_records') deletes an officer's row 365
// days after the lookup, and lookups, screening runs, matches, decisions,
// incomes and ratings after 2,190. A match waits for its last decision, a run
// for its matches and a lookup for its officers, and anything about a person
// on a legal hold stays until the hold is lifted. Nothing of another tenant's
// is touched, and even the function's owner cannot delete a row early.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { addOrganisation } from '../party/fixtures.ts';
import { holdRow } from '../privacy/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addList, addPerson, matchRow, officerRow, runRow, snapshotRow } from './fixtures.ts';

const YEAR = 365;
const SIX_YEARS = 2190;

// In the order the function deletes them.
const TABLES = [
  'match_decision',
  'screening_match',
  'screening_run',
  'lookup_officer',
  'lookup_snapshot',
  'organisation_income',
  'organisation_rating',
] as const;
type Table = (typeof TABLES)[number];

let list: string;

/** One tenant's rows as they stand after years, which only time makes, so the tables' own rules are off. */
class Past {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly client: pg.ClientBase;

  constructor(client: pg.ClientBase, tenant: TestTenant, member: string) {
    this.client = client;
    this.tenant = tenant;
    this.member = member;
  }

  async add(table: Table, time: string, daysAgo: number, row: Row): Promise<string> {
    const { rows } = await this.client.query<{ at: Date }>(
      'SELECT now() - make_interval(days => $1) AS at',
      [daysAgo],
    );
    return insertRow(this.client, `assure.${table}`, { ...row, [time]: rows[0]?.at });
  }

  organisation = () => addOrganisation(this.client, this.tenant);
  person = () => addPerson(this.client, this.tenant);

  snapshot = async (daysAgo: number) =>
    this.add(
      'lookup_snapshot',
      'fetched_at',
      daysAgo,
      snapshotRow(this.tenant, await this.organisation()),
    );

  officer = (snapshot: string, daysAgo: number, person?: string) =>
    this.add(
      'lookup_officer',
      'created_at',
      daysAgo,
      officerRow(
        this.tenant,
        snapshot,
        person === undefined
          ? {}
          : { person_id: person, linked_by: this.member, linked_at: new Date() },
      ),
    );

  run = (party: string, daysAgo: number) =>
    this.add('screening_run', 'created_at', daysAgo, runRow(this.tenant, party));

  match = (run: string, party: string, daysAgo: number, change: Row = {}) =>
    this.add(
      'screening_match',
      'created_at',
      daysAgo,
      matchRow(this.tenant, run, party, list, change),
    );

  decision = (match: string, daysAgo: number) =>
    this.add('match_decision', 'decided_at', daysAgo, {
      tenant_id: this.tenant.id,
      match_id: match,
      outcome: 'not_a_match',
      reason_code: 'different_name',
      decided_by: this.member,
    });

  income = async (daysAgo: number) =>
    this.add('organisation_income', 'created_at', daysAgo, {
      tenant_id: this.tenant.id,
      organisation_id: await this.organisation(),
      income_minor: 1_000_000,
      currency: 'GBP',
      year_end: '2020-03-31',
      source: 'annual_accounts',
      entered_by: this.member,
    });

  rating = async (daysAgo: number) =>
    this.add('organisation_rating', 'created_at', daysAgo, {
      tenant_id: this.tenant.id,
      organisation_id: await this.organisation(),
      rating: 'high',
      rated_by: this.member,
    });

  hold = (person: string) =>
    insertRow(this.client, 'privacy.legal_hold', holdRow(this.tenant, person, this.member));
}

async function asPast<T>(tenant: TestTenant, work: (past: Past) => Promise<T>): Promise<T> {
  return asMigratorIn(tenant.id, async (client) => {
    const member = await addMember(client, tenant, ['programme_manager']);
    for (const table of TABLES)
      await client.query(`ALTER TABLE assure.${table} DISABLE TRIGGER USER`);
    const made = await work(new Past(client, tenant, member));
    for (const table of TABLES)
      await client.query(`ALTER TABLE assure.${table} ENABLE TRIGGER USER`);
    return made;
  });
}

/** One call as the nightly sweep makes it: what it deleted from each table, by table. */
async function sweep(tenant: TestTenant): Promise<Partial<Record<Table, number>>> {
  const rows = await withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
    const { rows: applied } = await client.query<{
      target: string;
      deleted: number;
      anonymised: number;
    }>("SELECT * FROM app.apply_retention('due_diligence_records')");
    await client.query('COMMIT');
    return applied;
  });
  expect(rows.map(({ target }) => target)).toEqual(TABLES.map((table) => `assure.${table}`));
  expect(rows.every(({ anonymised }) => anonymised === 0)).toBe(true);
  return Object.fromEntries(
    rows.flatMap(({ target, deleted }) =>
      deleted === 0 ? [] : [[target.slice('assure.'.length), deleted]],
    ),
  );
}

/** Which of the named rows are still there. */
const left = (tenant: TestTenant, rows: Readonly<Record<string, string>>) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows: found } = await client.query<{ id: string }>(
      TABLES.map((table) => `SELECT id FROM assure.${table}`).join(' UNION ALL '),
    );
    const ids = new Set(found.map(({ id }) => id));
    return Object.keys(rows).filter((name) => ids.has(rows[name] ?? ''));
  });

const events = (tenant: TestTenant) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ actor_kind: string; changes: Row }>(
      `SELECT actor_kind, changes FROM app.audit_event
        WHERE action = 'platform.retention.applied'`,
    );
    return rows;
  });

beforeAll(async () => {
  const tenant = await createTestTenant();
  list = await asMigratorIn(tenant.id, (client) => addList(client));
}, 60_000);

describe("app.apply_retention('due_diligence_records')", { timeout: 60_000 }, () => {
  it('deletes each record the day after its time is up, and nothing before', async () => {
    const tenant = await createTestTenant();
    const rows = await asPast(tenant, async (past) => {
      const party = await past.organisation();
      const oldRun = await past.run(party, SIX_YEARS + 1);
      const oldMatch = await past.match(oldRun, party, SIX_YEARS + 1);
      const newRun = await past.run(party, SIX_YEARS - 1);
      const newMatch = await past.match(newRun, party, SIX_YEARS - 1);
      const newSnapshot = await past.snapshot(SIX_YEARS - 1);
      return {
        oldRun,
        oldMatch,
        oldDecision: await past.decision(oldMatch, SIX_YEARS + 1),
        oldSnapshot: await past.snapshot(SIX_YEARS + 1),
        oldOfficer: await past.officer(newSnapshot, YEAR + 1),
        oldIncome: await past.income(SIX_YEARS + 1),
        oldRating: await past.rating(SIX_YEARS + 1),
        newRun,
        newMatch,
        newDecision: await past.decision(newMatch, SIX_YEARS - 1),
        newSnapshot,
        newOfficer: await past.officer(newSnapshot, YEAR - 1),
        newIncome: await past.income(SIX_YEARS - 1),
        newRating: await past.rating(SIX_YEARS - 1),
      };
    });

    expect(await sweep(tenant)).toEqual(Object.fromEntries(TABLES.map((table) => [table, 1])));
    expect(await left(tenant, rows)).toEqual(
      Object.keys(rows).filter((name) => name.startsWith('new')),
    );
    const written = await events(tenant);
    expect(written).toHaveLength(TABLES.length);
    expect(written).toEqual(
      expect.arrayContaining(
        TABLES.map((table) => ({
          actor_kind: 'system',
          changes: {
            policy: 'due_diligence_records',
            target: `assure.${table}`,
            deleted: 1,
          },
        })),
      ),
    );
    // A second night finds nothing and says nothing.
    expect(await sweep(tenant)).toEqual({});
    expect(await events(tenant)).toHaveLength(TABLES.length);
  });

  it('keeps a match for its last decision and a run for its matches', async () => {
    const tenant = await createTestTenant();
    const rows = await asPast(tenant, async (past) => {
      const party = await past.organisation();
      const run = await past.run(party, SIX_YEARS + 30);
      const decidedAgain = await past.match(run, party, SIX_YEARS + 30);
      return {
        run,
        decidedAgain,
        neverDecided: await past.match(run, party, SIX_YEARS + 30),
        firstDecision: await past.decision(decidedAgain, SIX_YEARS + 20),
        lastDecision: await past.decision(decidedAgain, SIX_YEARS - 20),
      };
    });
    expect(await sweep(tenant)).toEqual({ match_decision: 1, screening_match: 1 });
    expect(await left(tenant, rows)).toEqual(['run', 'decidedAgain', 'lastDecision']);
  });

  it("deletes an officer's name while a match raised from it stays, still about the same person", async () => {
    const tenant = await createTestTenant();
    const { match, person, officer, snapshot } = await asPast(tenant, async (past) => {
      const linked = await past.person();
      const found = await past.snapshot(YEAR + 1);
      const named = await past.officer(found, YEAR + 1, linked);
      const party = await past.organisation();
      const run = await past.run(party, YEAR);
      return {
        person: linked,
        snapshot: found,
        officer: named,
        match: await past.match(run, party, YEAR, {
          name_source: 'officer',
          officer_id: named,
          subject_party_id: linked,
        }),
      };
    });
    expect(await sweep(tenant)).toEqual({ lookup_officer: 1 });
    expect(await left(tenant, { match, officer, snapshot })).toEqual(['match', 'snapshot']);
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query('SELECT officer_id, subject_party_id FROM assure.screening_match'),
    );
    expect(rows).toEqual([{ officer_id: null, subject_party_id: person }]);
  });

  it('leaves everything about a person on a legal hold until it is lifted', async () => {
    const tenant = await createTestTenant();
    const { hold, rows } = await asPast(tenant, async (past) => {
      const held = await past.person();
      const party = await past.organisation();
      const snapshot = await past.snapshot(SIX_YEARS + 1);
      const matchRun = await past.run(party, SIX_YEARS + 1);
      const match = await past.match(matchRun, party, SIX_YEARS + 1, {
        name_source: 'party',
        subject_party_id: held,
      });
      return {
        hold: await past.hold(held),
        rows: {
          snapshot,
          officer: await past.officer(snapshot, SIX_YEARS + 1, held),
          matchRun,
          match,
          decision: await past.decision(match, SIX_YEARS + 1),
          ownRun: await past.run(held, SIX_YEARS + 1),
          othersOfficer: await past.officer(snapshot, SIX_YEARS + 1),
        },
      };
    });
    expect(await sweep(tenant)).toEqual({ lookup_officer: 1 });
    expect(await left(tenant, rows)).toEqual(
      Object.keys(rows).filter((name) => name !== 'othersOfficer'),
    );

    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE privacy.legal_hold SET lifted_at = now(), lifted_by = created_by WHERE id = $1`,
        [hold],
      ),
    );
    expect(await sweep(tenant)).toEqual({
      match_decision: 1,
      screening_match: 1,
      screening_run: 2,
      lookup_officer: 1,
      lookup_snapshot: 1,
    });
    expect(await left(tenant, rows)).toEqual([]);
  });

  it('stops at 1000 rows of a table a call, and at the tenant that is set', async () => {
    const tenant = await createTestTenant();
    const elsewhere = await createTestTenant();
    const other = await asPast(elsewhere, async (past) => ({ rating: await past.rating(9999) }));
    await asPast(tenant, async (past) => {
      const snapshot = await past.snapshot(YEAR + 1);
      await past.client.query(
        `INSERT INTO assure.lookup_officer (tenant_id, snapshot_id, name, role, created_at)
         SELECT $1, $2, 'Synthetic Officer ' || n, 'trustee', now() - interval '366 days'
           FROM generate_series(1, 1001) AS n`,
        [tenant.id, snapshot],
      );
    });
    expect(await sweep(tenant)).toEqual({ lookup_officer: 1000 });
    expect(await sweep(tenant)).toEqual({ lookup_officer: 1 });
    expect(await sweep(tenant)).toEqual({});
    expect(await left(elsewhere, other)).toEqual(['rating']);
  });

  it("holds even the function's owner to rows whose time is up", async () => {
    const tenant = await createTestTenant();
    const rows = await asPast(tenant, async (past) => {
      const snapshot = await past.snapshot(SIX_YEARS - 1);
      return {
        snapshot,
        officer: await past.officer(snapshot, YEAR - 1),
        rating: await past.rating(SIX_YEARS - 1),
      };
    });
    await asMigratorIn(tenant.id, async (client) => {
      await client.query('SET LOCAL ROLE owner_app_apply_retention');
      for (const table of TABLES) {
        const { rowCount } = await client.query(
          `DELETE FROM assure.${table} WHERE tenant_id = $1`,
          [tenant.id],
        );
        expect(rowCount, table).toBe(0);
      }
    });
    expect(await left(tenant, rows)).toEqual(Object.keys(rows));
  });

  it('can be reached through app.apply_retention() alone', async () => {
    const tenant = await createTestTenant();
    for (const role of ['app_api', 'app_worker'] as const) {
      await withClient(role, async (client) => {
        await client.query('BEGIN');
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
        expect(await outcome(client, 'SELECT * FROM assure.clear_due_records(1)', []), role).toBe(
          '42501',
        );
        await client.query('ROLLBACK');
      });
    }
  });
});
