// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads a module's warehouse contribution against the test database, as
// app_api (a report in the console) and as app_warehouse (a feed), so a
// module's test can show that both see one tenant's rows and nothing else.

import { createDatabase } from '../src/database.ts';
import { asWarehouseReader } from '../src/operator.ts';
import { trustedTenantId, withTenant } from '../src/tenant-context.ts';
import { databaseSettings } from './connect.ts';

type Rows = Record<string, readonly Record<string, unknown>[]>;

/** Each table's reader; the calendar is the one a contribution is given. */
interface Readable<Tx> {
  readonly tables: Readonly<
    Record<
      string,
      (
        tx: Tx,
        tenant: { timezone: string; fiscalYearStartMonth: number },
      ) => Promise<readonly object[]>
    >
  >;
}

const calendar = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };

function open(role: 'app_api' | 'app_worker') {
  const { host, port, database, password } = databaseSettings(role, 2);
  const settings = { host, port, database, password, maxConnections: 2 };
  return role === 'app_api'
    ? createDatabase<unknown>({
        ...settings,
        role: 'app_api',
        applicationName: 'tps-db-tests',
      })
    : createDatabase<unknown>({
        ...settings,
        role: 'app_worker',
        applicationName: 'tps-db-tests',
      });
}

type Database = ReturnType<typeof open>;
type Tx = Parameters<Parameters<typeof withTenant<unknown, unknown>>[2]>[0];

async function readAll(contribution: Readable<Tx>, tx: Tx): Promise<Rows> {
  const rows: Rows = {};
  for (const [table, read] of Object.entries(contribution.tables)) {
    rows[table] = (await read(tx, calendar)) as readonly Record<string, unknown>[];
  }
  return rows;
}

async function using<T>(db: Database, run: (db: Database) => Promise<T>): Promise<T> {
  try {
    return await run(db);
  } finally {
    await db.destroy();
  }
}

/** Every table's rows in the tenant, as a report in the console reads them. */
export const readAsReport = (contribution: Readable<Tx>, tenant: string): Promise<Rows> =>
  using(open('app_api'), (db) =>
    withTenant(db, trustedTenantId(tenant), (tx) => readAll(contribution, tx)),
  );

/** Every table's rows in the tenant, as a feed reads them. */
export const readAsFeed = (contribution: Readable<Tx>, tenant: string): Promise<Rows> =>
  using(open('app_worker'), (db) =>
    withTenant(db, trustedTenantId(tenant), (tx) =>
      asWarehouseReader(tx, (reader) => readAll(contribution, reader)),
    ),
  );
