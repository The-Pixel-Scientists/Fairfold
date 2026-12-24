// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo's reset empties its database first (seed/demo.ts). The hosted
// demo's server is small, so how many locks that takes matters: dropping
// everything at once stopped v1.0.0's own reset with "out of shared memory".
// It makes a copy of the test database, so it runs in the db-admin project.

import { randomBytes } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { withSuperuser } from '../scripts/db.ts';
import { MAINTENANCE_DATABASE, readDatabaseName } from '../scripts/settings.ts';
import { markDemo, wipe } from '../seed/demo.ts';

const testDatabase = readDatabaseName(process.env, 'TPS_TEST_DB_NAME');
const copy = `${testDatabase}_${randomBytes(4).toString('hex')}`;
/** What the hosted demo's database holds at least: 64 locks for each of 60 connections. */
const SMALL_SERVER = 64 * 60;

const asMigrator = (work: (client: pg.Client) => Promise<void>): Promise<void> =>
  withSuperuser(process.env, copy, async (client) => {
    await client.query('SET ROLE migrator');
    await work(client);
  });

/** Every schema migrator owns, and every table in one. */
const ownedBy = async (client: pg.ClientBase): Promise<string[]> => {
  const { rows } = await client.query<{ name: string }>(
    `SELECT concat_ws('.', n.nspname, c.relname) AS name
       FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relkind IN ('r', 'p')
      WHERE n.nspowner = 'migrator'::regrole AND n.nspname <> 'public'
      ORDER BY name`,
  );
  return rows.map(({ name }) => name);
};

beforeAll(async () => {
  await withSuperuser(process.env, MAINTENANCE_DATABASE, async (client) => {
    await client.query(`CREATE DATABASE ${copy} TEMPLATE ${testDatabase} OWNER migrator`);
  });
}, 60_000);

afterAll(async () => {
  await withSuperuser(process.env, MAINTENANCE_DATABASE, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${copy} WITH (FORCE)`);
  });
});

describe("the demo's wipe", { timeout: 120_000 }, () => {
  it('refuses a database that is not a demo, and leaves it whole', async () => {
    await asMigrator(async (client) => {
      const before = await ownedBy(client);
      await expect(wipe(client, copy)).rejects.toThrow('it is not a demo database');
      expect(before).toContain('app.tenant');
      expect(await ownedBy(client)).toEqual(before);
    });
  });

  it('drops everything, and never holds more locks than a small server has', async () => {
    await asMigrator(async (client) => {
      await markDemo(client);
      let most = 0;
      const counted = new Proxy(client, {
        get(target, name) {
          const value: unknown = Reflect.get(target, name);
          if (typeof value !== 'function') return value;
          if (name !== 'query') return value.bind(target) as unknown;
          return async (text: string, values?: unknown[]) => {
            if (text === 'COMMIT') {
              const { rows } = await target.query<{ held: number }>(
                'SELECT count(*)::int AS held FROM pg_locks WHERE pid = pg_backend_pid()',
              );
              most = Math.max(most, rows[0]?.held ?? 0);
            }
            return target.query(text, values);
          };
        },
      });
      await wipe(counted, copy);
      expect(await ownedBy(client)).toEqual([]);
      expect(most).toBeGreaterThan(0);
      expect(most).toBeLessThan(SMALL_SERVER / 2);
    });
  });

  it('refuses an empty database without the mark, before anything fills it', async () => {
    await asMigrator(async (client) => {
      await client.query(`COMMENT ON DATABASE ${copy} IS NULL`);
      expect(await ownedBy(client)).toEqual([]);
      await expect(wipe(client, copy)).rejects.toThrow('it is not a demo database');
    });
  });
});
