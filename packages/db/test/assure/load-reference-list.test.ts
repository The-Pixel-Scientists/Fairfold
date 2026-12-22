// SPDX-License-Identifier: AGPL-3.0-or-later
//
// assure.load_reference_list() (migration 0128, ADR 0031): the one writer of
// the reference lists, for app_worker alone. A new file becomes the current
// version with its rows and supersedes the one before; the same file again
// only records the check; entries of versions superseded more than 90 days
// ago go, and no version row ever does. Each test runs in a transaction that
// is rolled back, so no other test ever sees a current list.

import { createHash } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { RIGHTS_ROLES, withRoleClient } from '../connect.ts';
import { asMigratorIn, createTestTenant, outcome } from '../tenants.ts';
import { addEntry, addList } from './fixtures.ts';

const hash = (text: string) => createHash('sha256').update(text).digest();

const row = (designation: string, name: string, change: object = {}) => ({
  designation_id: designation,
  entry_kind: 'entity',
  name_type: 'primary',
  name,
  normalised_name: name.toLowerCase(),
  regime: 'Synthetic regime',
  designated_on: '2026-01-05',
  dates_of_birth: [],
  nationalities: [],
  country: null,
  ...change,
});

const ROWS = [
  row('TST0101', 'Invented Trading Company'),
  row('TST0102', 'Invented Listed Person', {
    entry_kind: 'individual',
    dates_of_birth: ['1970', '1970-01-02'],
    nationalities: ['Invented country'],
    country: 'Invented country',
  }),
];

const LOAD = 'SELECT assure.load_reference_list($1, $2, $3, $4)';

/** `work` as app_worker in a transaction that is always rolled back. */
const asWorker = <T>(work: (client: pg.ClientBase) => Promise<T>) =>
  withRoleClient('app_worker', async (client) => {
    await client.query('BEGIN');
    try {
      return await work(client);
    } finally {
      await client.query('ROLLBACK');
    }
  });

const load = (
  client: pg.ClientBase,
  sha256: Buffer,
  publishedOn: string | null,
  rows: unknown[],
  source = 'uk_sanctions_list',
) => client.query(LOAD, [source, publishedOn, sha256, JSON.stringify(rows)]);

const versions = async (client: pg.ClientBase) =>
  (
    await client.query<{ id: string; current: boolean; row_count: number; checked: boolean }>(
      `SELECT id, superseded_at IS NULL AS current, row_count,
              last_checked_at > downloaded_at AS checked
         FROM assure.reference_list WHERE source = 'uk_sanctions_list'
        ORDER BY downloaded_at, id`,
    )
  ).rows;

const entriesOf = async (client: pg.ClientBase, list: string) =>
  (
    await client.query<{ designation_id: string; dates_of_birth: string[]; current: boolean }>(
      `SELECT designation_id, dates_of_birth, superseded_at IS NULL AS current
         FROM assure.sanctions_entry WHERE list_id = $1 ORDER BY designation_id`,
      [list],
    )
  ).rows;

let old: { list: string; entry: string };

beforeAll(async () => {
  const tenant = await createTestTenant();
  // A version superseded long ago, whose entries the next load removes.
  old = await asMigratorIn(tenant.id, async (client) => {
    const list = await addList(client, {
      published_on: '2026-01-01',
      downloaded_at: '2026-01-01T06:00:00Z',
      last_checked_at: '2026-01-01T06:00:00Z',
      superseded_at: '2026-02-01T06:00:00Z',
    });
    return { list, entry: await addEntry(client, list) };
  });
}, 60_000);

describe('assure.load_reference_list', { timeout: 30_000 }, () => {
  it('makes a new file the current version, with its rows, and supersedes the one before', async () => {
    await asWorker(async (client) => {
      await load(client, hash('first'), '2026-12-01', ROWS);
      const [first] = (await versions(client)).filter((version) => version.current);
      expect(first).toMatchObject({ current: true, row_count: 2 });
      expect(await entriesOf(client, first?.id ?? '')).toEqual([
        { designation_id: 'TST0101', dates_of_birth: [], current: true },
        { designation_id: 'TST0102', dates_of_birth: ['1970', '1970-01-02'], current: true },
      ]);

      await load(client, hash('second'), '2026-12-02', ROWS.slice(0, 1));
      const after = await versions(client);
      const current = after.filter((version) => version.current);
      expect(current).toHaveLength(1);
      expect(current[0]).toMatchObject({ row_count: 1 });
      expect(after.find((version) => version.id === first?.id)?.current).toBe(false);
      expect((await entriesOf(client, first?.id ?? '')).map((entry) => entry.current)).toEqual([
        false,
        false,
      ]);
    });
  });

  it('only records the check when the file is the current one', async () => {
    await asWorker(async (client) => {
      await load(client, hash('same'), '2026-12-01', ROWS);
      const where =
        "FROM assure.reference_list WHERE source = 'uk_sanctions_list' AND superseded_at IS NULL";
      const before = await client.query<{ id: string; at: string }>(
        `SELECT id, ctid::text AS at ${where}`,
      );
      const count = await client.query('SELECT count(*) FROM assure.sanctions_entry');

      await load(client, hash('same'), null, []);

      const after = await client.query<{ id: string; at: string }>(
        `SELECT id, ctid::text AS at ${where}`,
      );
      // The same version, rewritten in place: its last_checked_at was set.
      expect(after.rows.map(({ id }) => id)).toEqual(before.rows.map(({ id }) => id));
      expect(after.rows[0]?.at).not.toBe(before.rows[0]?.at);
      expect((await client.query('SELECT count(*) FROM assure.sanctions_entry')).rows).toEqual(
        count.rows,
      );
    });
  });

  it('removes the entries of versions superseded more than 90 days ago, never a version', async () => {
    await asWorker(async (client) => {
      await load(client, hash('third'), '2026-12-03', ROWS);
      expect(await entriesOf(client, old.list)).toEqual([]);
      const listed = await client.query('SELECT id FROM assure.reference_list WHERE id = $1', [
        old.list,
      ]);
      expect(listed.rowCount).toBe(1);
    });
  });

  it('loads a charity register, and drops the rows of the version it replaces', async () => {
    const charity = (identifier: string, change: object = {}) => ({
      identifier,
      name: 'Invented Charity',
      status: 'registered',
      registered_on: '2014-05-12',
      accounts_period_end: '2026-03-31',
      income_minor: 4_250_000,
      ...change,
    });
    const rows = (client: pg.ClientBase) =>
      client.query<{ scheme: string; identifier: string }>(
        'SELECT scheme, identifier FROM assure.register_entry ORDER BY identifier',
      );
    await asWorker(async (client) => {
      const none = await rows(client);
      expect(none.rows).toEqual([]);
      await load(
        client,
        hash('sc1'),
        '2026-12-01',
        [charity('SC999001'), charity('SC999002')],
        'oscr_register',
      );
      await load(client, hash('ni1'), '2026-12-01', [charity('199901')], 'ccni_register');
      await load(client, hash('sc2'), '2026-12-02', [charity('SC999003')], 'oscr_register');
      expect((await rows(client)).rows).toEqual([
        { scheme: 'GB-NIC', identifier: '199901' },
        { scheme: 'GB-SC', identifier: 'SC999003' },
      ]);
      // The other register's number, a figure with no year, and a live charity with a day it left.
      for (const bad of [
        charity('199901'),
        charity('SC999004', { accounts_period_end: null }),
        charity('SC999004', { removed_on: '2026-01-01' }),
      ]) {
        expect(
          await outcome(client, LOAD, [
            'oscr_register',
            '2026-12-03',
            hash('bad'),
            JSON.stringify([bad]),
          ]),
        ).toBe('23514');
      }
      for (const text of [
        "UPDATE assure.register_entry SET name = 'Changed'",
        'DELETE FROM assure.register_entry',
      ]) {
        expect(await outcome(client, text)).toBe('42501');
      }
    });
  });

  it('refuses another source, a bad hash, a new file without its rows, and a bad row', async () => {
    await asWorker(async (client) => {
      const before = (await versions(client)).length;
      const refused = (text: string, values: unknown[]) => outcome(client, text, values);
      expect(
        await refused(LOAD, ['another_list', '2026-12-01', hash('x'), JSON.stringify(ROWS)]),
      ).toBe('22023');
      expect(await refused(LOAD, ['uk_sanctions_list', '2026-12-01', Buffer.alloc(4), '[]'])).toBe(
        '22023',
      );
      expect(await refused(LOAD, ['uk_sanctions_list', null, hash('y'), '[]'])).toBe('22023');
      expect(
        await refused(LOAD, [
          'uk_sanctions_list',
          '2026-12-01',
          hash('z'),
          JSON.stringify([row('TST0103', 'Invented', { entry_kind: 'vessel' })]),
        ]),
      ).toBe('23514');
      expect((await versions(client)).length).toBe(before);
    });
  });

  it('may be run by app_worker alone', async () => {
    for (const role of RIGHTS_ROLES.filter((name) => name !== 'app_worker')) {
      const state = await withRoleClient(role, async (client) => {
        await client.query('BEGIN');
        try {
          return await outcome(client, LOAD, ['uk_sanctions_list', '2026-12-01', hash('w'), '[]']);
        } finally {
          await client.query('ROLLBACK');
        }
      });
      expect(state, role).toBe('42501');
    }
  });
});
