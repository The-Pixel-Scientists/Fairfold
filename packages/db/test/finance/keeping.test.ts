// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long bank details are kept (migration 0468, ADR 0043):
// app.apply_retention('bank_details') clears a version seven years after the
// last payment that used it, or a year after it was replaced or stopped if
// none did. The row stays. What a payee is paid to now stays, and so does
// everything of somebody under a legal hold, or of another tenant.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { addPerson } from '../party/fixtures.ts';
import { holdRow } from '../privacy/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addPayee, addStaff, requestRow, versionRow, type Member } from './fixtures.ts';

const TABLES = ['bank_account_version', 'payment_request', 'payment_run', 'payment_run_item'];

let tenant: TestTenant;
let member: Member;

/** A moment so long ago, less the days given: '7 years' and 1 is a day short of seven years. */
const ago = async (client: pg.ClientBase, time: string, less = 0): Promise<Date> => {
  const { rows } = await client.query<{ at: Date }>(
    'SELECT now() - $1::interval + make_interval(days => $2) AS at',
    [time, less],
  );
  return rows[0]?.at ?? new Date();
};

/** Rows as they stand after years, which only time makes, so the tables' own rules are off. */
const asPast = <T>(on: TestTenant, work: (client: pg.ClientBase) => Promise<T>) =>
  asMigratorIn(on.id, async (client) => {
    for (const table of TABLES)
      await client.query(`ALTER TABLE finance.${table} DISABLE TRIGGER USER`);
    const made = await work(client);
    for (const table of TABLES)
      await client.query(`ALTER TABLE finance.${table} ENABLE TRIGGER USER`);
    return made;
  });

/** Bank details in use from `since` on. */
const approved = async (
  client: pg.ClientBase,
  on: TestTenant,
  by: Member,
  payee: string,
  since: string,
  change: Row = {},
) => {
  const at = await ago(client, since);
  return insertRow(
    client,
    'finance.bank_account_version',
    versionRow(on, payee, by, {
      status: 'approved',
      proposed_at: at,
      approved_at: at,
      active_from: at,
      ...change,
    }),
  );
};

/** A run that used `version`, in the state `run` says. */
const used = async (
  client: pg.ClientBase,
  on: TestTenant,
  by: Member,
  payee: string,
  version: string,
  run: Row,
) => {
  const request = await insertRow(
    client,
    'finance.payment_request',
    requestRow(on, payee, by, { base_currency: 'GBP', base_amount_minor: 250_000 }),
  );
  const made = await insertRow(client, 'finance.payment_run', {
    tenant_id: on.id,
    created_by: by.id,
    ...run,
  });
  await insertRow(client, 'finance.payment_run_item', {
    tenant_id: on.id,
    run_id: made,
    request_id: request,
    bank_account_version_id: version,
    payee_party_id: payee,
    amount_minor: 1000,
    currency: 'GBP',
  });
};

const paid = (by: Member, at: Date): Row => ({
  status: 'paid',
  created_at: at,
  submitted_at: at,
  released_at: at,
  released_by: by.id,
  release_count: 1,
  file_sha256: Buffer.alloc(32),
  paid_on: at,
  paid_at: at,
  paid_by: by.id,
});

function sweep(on: TestTenant) {
  return withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [on.id]);
    const { rows } = await client.query<object>(
      "SELECT * FROM app.apply_retention('bank_details')",
    );
    await client.query('COMMIT');
    return rows;
  });
}

const cleared = (count: number) => [
  { target: 'finance.bank_account_version', deleted: 0, anonymised: count },
];

/** Whether each version's details are gone, by its name here. */
const gone = (on: TestTenant, versions: Readonly<Record<string, string>>) =>
  asMigratorIn(on.id, async (client) => {
    const { rows } = await client.query<{ id: string; gone: boolean }>(
      'SELECT id, details_deleted_at IS NOT NULL AS gone FROM finance.bank_account_version',
    );
    const found = new Map(rows.map(({ id, gone: isGone }) => [id, isGone]));
    return Object.fromEntries(Object.entries(versions).map(([name, id]) => [name, found.get(id)]));
  });

beforeAll(async () => {
  tenant = await createTestTenant();
  member = await addStaff(tenant);
}, 60_000);

describe("app.apply_retention('bank_details')", { timeout: 60_000 }, () => {
  it('clears details no longer in use once their time is up, once, and says so', async () => {
    const elsewhere = await createTestTenant();
    const theirs = await addStaff(elsewhere);
    const stranger = await addPayee(elsewhere);
    const strangers = await asPast(elsewhere, async (client) => {
      const old = await approved(client, elsewhere, theirs, stranger, '9 years');
      await approved(client, elsewhere, theirs, stranger, '2 years');
      return old;
    });

    const payees = await Promise.all(Array.from({ length: 6 }, () => addPayee(tenant)));
    const versions = await asPast(tenant, async (client) => {
      const [first = '', second = '', third = '', fourth = '', fifth = '', sixth = ''] = payees;
      const closed = async (time: string, less: number): Promise<Row> => ({
        status: 'withdrawn',
        approved_at: null,
        active_from: null,
        closed_at: await ago(client, time, less),
        closed_by: member.id,
        close_reason: 'entered_in_error',
      });
      const since = async (payee: string, time: string, change?: Row) =>
        approved(client, tenant, member, payee, time, change);
      const seven = await ago(client, '7 years', -2);
      const nearly = await ago(client, '7 years', 2);

      const paidLongAgo = await since(first, '9 years');
      await used(client, tenant, member, first, paidLongAgo, paid(member, seven));
      const paidLongAgoAndSince = await since(second, '9 years');
      await used(client, tenant, member, second, paidLongAgoAndSince, paid(member, seven));
      await used(client, tenant, member, second, paidLongAgoAndSince, paid(member, nearly));
      const inARunNotPaid = await since(third, '9 years');
      await used(client, tenant, member, third, inARunNotPaid, {});
      const usedForNothing = await since(fourth, '9 years');
      return {
        paidLongAgo,
        paidLongAgoAndSince,
        inARunNotPaid,
        usedForNothing,
        // What each is paid to now, which has been so for two years.
        nowFirst: await since(first, '2 years'),
        nowSecond: await since(second, '2 years'),
        nowThird: await since(third, '2 years'),
        nowFourth: await since(fourth, '2 years'),
        // Never replaced, however long ago it was last used.
        stillInUse: await since(fifth, '20 years'),
        replacedLately: await since(sixth, '3 years'),
        nowSixth: await since(sixth, '11 months'),
        stoppedOverAYearAgo: await since(sixth, '3 years', await closed('1 year', -2)),
        stoppedLately: await since(sixth, '3 years', await closed('1 year', 2)),
        waiting: await insertRow(
          client,
          'finance.bank_account_version',
          versionRow(tenant, sixth, member, { proposed_at: await ago(client, '3 years') }),
        ),
      };
    });

    expect(await sweep(tenant)).toEqual(cleared(3));
    expect(await sweep(tenant)).toEqual(cleared(0));
    const all = await gone(tenant, versions);
    expect(Object.keys(all).filter((name) => all[name])).toEqual([
      'paidLongAgo',
      'usedForNothing',
      'stoppedOverAYearAgo',
    ]);
    expect(await gone(elsewhere, { strangers })).toEqual({ strangers: false });

    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query<Row>(
        `SELECT account_name, sort_code, account_number, account_last4, fingerprint, status,
                proposed_by = $2 AS known_by
           FROM finance.bank_account_version WHERE id = $1`,
        [versions.paidLongAgo, member.id],
      ),
    );
    expect(rows).toEqual([
      {
        account_name: null,
        sort_code: null,
        account_number: null,
        account_last4: null,
        fingerprint: null,
        status: 'approved',
        known_by: true,
      },
    ]);
    const events = await asMigratorIn(tenant.id, (client) =>
      client.query<{ changes: unknown }>(
        "SELECT changes FROM app.audit_event WHERE action = 'platform.retention.applied'",
      ),
    );
    expect(events.rows.map(({ changes }) => changes)).toEqual([
      { policy: 'bank_details', target: 'finance.bank_account_version', anonymised: 3 },
    ]);
  });

  it('clears what is left of somebody erased, and leaves anybody on hold', async () => {
    const on = await createTestTenant();
    const by = await addStaff(on);
    const [erased, held] = await asMigratorIn(on.id, async (client) => [
      await addPerson(client, on),
      await addPerson(client, on),
    ]);
    const versions = await asPast(on, async (client) => {
      const long = await ago(client, '7 years', -2);
      const lastPaid = async (payee: string) => {
        const version = await approved(client, on, by, payee, '9 years');
        await used(client, on, by, payee, version, paid(by, long));
        return version;
      };
      return { erased: await lastPaid(erased), held: await lastPaid(held) };
    });
    // In use still, as far as anybody has said, until the payee is erased.
    expect(await sweep(on)).toEqual(cleared(0));
    const hold = await asPast(on, async (client) => {
      await approved(client, on, by, held, '2 years');
      await client.query(
        `UPDATE party.person
            SET given_name = NULL, family_name = NULL, phone = NULL, user_id = NULL,
                email = id::text || '@erased.invalid'
          WHERE id = $1`,
        [erased],
      );
      await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [erased]);
      return insertRow(client, 'privacy.legal_hold', holdRow(on, held, by.id));
    });
    expect(await sweep(on)).toEqual(cleared(1));
    expect(await gone(on, versions)).toEqual({ erased: true, held: false });
    await asMigratorIn(on.id, (client) =>
      client.query(
        'UPDATE privacy.legal_hold SET lifted_at = now(), lifted_by = $2 WHERE id = $1',
        [hold, by.id],
      ),
    );
    expect(await sweep(on)).toEqual(cleared(1));
  });

  it('is the only way details in use go while their payee is on record', async () => {
    const payee = await addPayee(tenant);
    const version = await asPast(tenant, (client) =>
      approved(client, tenant, member, payee, '9 years'),
    );
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(
        await outcome(
          client,
          'UPDATE finance.bank_account_version SET account_number = NULL WHERE id = $1',
          [version],
        ),
      ).toBe('23514');
      expect(await outcome(client, 'SELECT finance.clear_due_details(1)')).toBe('42501');
    });
  });
});
