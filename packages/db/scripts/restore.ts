// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The database's part of restoring a backup (ADR 0011). ./fairfold restore
// runs the steps in order; docs/runbooks/restore.md gives them for a server
// run without the kit. Run from the repository root, as the superuser:
//
//   node packages/db/scripts/restore.ts prepare [--replace]
//   node packages/db/scripts/restore.ts settle [--without-newer-erasures]
//   node packages/db/scripts/restore.ts finish
//
// The backup goes into a database of its own, TPS_DB_NAME with `_restored`
// on the end, and the live one is not changed until the last statement of
// `finish` swaps their names. So a restore that fails at any point leaves
// the live database as it was.
//
//   prepare  Refuses while anything is connected to the live database, or
//            when that holds organisations and --replace is not given. Sets
//            the roles, drops what an earlier attempt left, and makes the
//            empty database the backup is loaded into, with its owners and
//            access rights.
//   settle   After the load, before anything else connects. Checks that the
//            platform key opens the backup's keys, sets restore mode,
//            cancels every job the backup caught waiting, so none runs or
//            sends again, applies newer migrations, and puts back the
//            erasures only the live database knows of.
//            Then erase-again.ts must run, with TPS_DB_NAME naming the
//            restored database.
//   finish   Refuses unless every organisation has been erased again in this
//            restore. Then clears restore mode and swaps the names, keeping
//            the old database under a name with the time in it.
//
// It prints counts, ids and database names only.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type pg from 'pg';

import { keyEncryptionKeys, unwrapKey } from '../src/subject-keys.ts';
import { migrateDatabase, prepareDatabase, withSuperuser } from './db.ts';
import { MAINTENANCE_DATABASE, readDatabaseName, readSecret, type Env } from './settings.ts';

const LEDGER_SQL = fileURLToPath(new URL('./restore-ledger.sql', import.meta.url));

/** The event erase-again.ts writes for a tenant once every tool is done. */
const REAPPLIED = 'platform.erasure.reapplied';
/** The events the database writes with a ledger row (migrations 0047, 0049 and 0438). */
const ERASURE_EVENTS = [
  'party.party.erased',
  'platform.subject_key.destroyed',
  'cases.case.erased',
];

/** PostgreSQL's longest name, in bytes; ours are ASCII. */
const MAX_NAME = 63;

function withSuffix(database: string, suffix: string): string {
  const name = `${database}_${suffix}`;
  if (name.length > MAX_NAME) throw new Error(`${database} is too long a name to restore beside.`);
  return name;
}

export const restoredName = (database: string): string => withSuffix(database, 'restored');

/** Such as tps_before_20261224t031500. */
const replacedName = (database: string, now: Date): string =>
  withSuffix(
    database,
    `before_${now.toISOString().slice(0, 19).replaceAll(/[-:]/g, '').toLowerCase()}`,
  );

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

async function exists(client: pg.Client, database: string): Promise<boolean> {
  const { rowCount } = await client.query('SELECT FROM pg_catalog.pg_database WHERE datname = $1', [
    database,
  ]);
  return rowCount === 1;
}

/** Whether a database holds a table; one that never ran the migrations does not. */
async function hasTable(client: pg.Client, table: string): Promise<boolean> {
  const { rows } = await client.query<{ found: boolean }>(
    'SELECT pg_catalog.to_regclass($1) IS NOT NULL AS found',
    [table],
  );
  return rows[0]?.found === true;
}

/** Refuse while the API, the worker or anything else could still write to the live database. */
async function refuseConnected(client: pg.Client, database: string): Promise<void> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT DISTINCT COALESCE(NULLIF(application_name, ''), usename, 'unnamed') AS name
       FROM pg_catalog.pg_stat_activity
      WHERE datname = $1 AND pid <> pg_catalog.pg_backend_pid() ORDER BY name`,
    [database],
  );
  if (rows.length > 0) {
    throw new Error(
      `Still connected to ${database}: ${rows.map(({ name }) => name).join(', ')}. Stop every service first.`,
    );
  }
}

export async function prepareRestore(env: Env, database: string, replace: boolean): Promise<void> {
  const restored = restoredName(database);
  const live = await withSuperuser(env, MAINTENANCE_DATABASE, async (client) => {
    if (!(await exists(client, database))) return false;
    await refuseConnected(client, database);
    return true;
  });
  if (live) {
    const tenants = await withSuperuser(env, database, async (client) => {
      if (!(await hasTable(client, 'app.tenant'))) return 0;
      const { rowCount } = await client.query('SELECT FROM app.tenant');
      return rowCount ?? 0;
    });
    if (tenants > 0 && !replace) {
      throw new Error(
        `This install already holds ${count(tenants, 'organisation', 'organisations')}. Add --replace to put the backup in their place. The database they are in is kept, under another name.`,
      );
    }
  }
  await withSuperuser(env, MAINTENANCE_DATABASE, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(restored)} WITH (FORCE)`);
  });
  await prepareDatabase(env, restored);
}

/**
 * Refuse a platform key that does not open the backup's subject keys: the
 * secrets here are not the ones the backup's install had, so sign-ins by
 * authenticator app and sealed values would all be unreadable.
 */
async function checkPlatformKey(client: pg.Client, env: Env): Promise<void> {
  const version = Number(env['TPS_SUBJECT_KEK_VERSION'] || '1');
  const { rows } = await client.query<{
    tenant_id: string;
    subject_party_id: string;
    wrapped_key: Buffer;
    kek_version: number;
  }>(
    `SELECT tenant_id, subject_party_id, wrapped_key, kek_version FROM app.subject_key
      WHERE wrapped_key IS NOT NULL AND kek_version = $1 LIMIT 1`,
    [version],
  );
  const [row] = rows;
  if (row === undefined) return;
  const keys = keyEncryptionKeys(version, readSecret(env, 'TPS_SUBJECT_KEK'));
  try {
    unwrapKey(keys, row.tenant_id, row.subject_party_id, row);
  } catch {
    throw new Error(
      'The secrets here are not the ones this backup was made with: subject_kek does not open its keys. Copy every secret back from your escrow, then restore again.',
    );
  }
}

interface LedgerRow {
  tenant_id: string;
  id: string;
  subject_party_id: string;
  kind: string;
  subject_key_id: string | null;
  audit_event_id: string | null;
  erased_at: Date;
  evidenced: boolean;
}

/** The live database's erasure ledger, each row with whether the live audit log has its event. */
async function readLiveLedger(env: Env, database: string): Promise<LedgerRow[]> {
  const found = await withSuperuser(env, MAINTENANCE_DATABASE, (client) =>
    exists(client, database),
  );
  if (!found) return [];
  return withSuperuser(env, database, async (client) => {
    if (!(await hasTable(client, 'app.erasure_ledger'))) return [];
    const { rows } = await client.query<LedgerRow>(
      `SELECT l.tenant_id, l.id, l.subject_party_id, l.kind, l.subject_key_id, l.audit_event_id,
              l.erased_at,
              EXISTS (SELECT FROM app.audit_event e
                       WHERE e.tenant_id = l.tenant_id AND e.id = l.audit_event_id
                         AND e.action = ANY ($1)) AS evidenced
         FROM app.erasure_ledger l`,
      [ERASURE_EVENTS],
    );
    return rows;
  });
}

async function carryErasures(env: Env, database: string, client: pg.Client): Promise<void> {
  let rows: LedgerRow[];
  try {
    rows = await readLiveLedger(env, database);
  } catch (error) {
    throw new Error(
      `The erasures in ${database} could not be read, so anyone erased since the backup would come back. To go on without them, add --without-newer-erasures.`,
      { cause: error },
    );
  }
  const { rows: held } = await client.query<{ id: string }>('SELECT id FROM app.erasure_ledger');
  const known = new Set(held.map(({ id }) => id));
  const newer = rows.filter(({ id }) => !known.has(id));
  const carried = newer.filter(({ evidenced }) => evidenced);
  await client.query('BEGIN');
  await client.query(
    `CREATE TEMPORARY TABLE carried_row (
       tenant_id uuid, id uuid, subject_party_id uuid, kind text, subject_key_id uuid,
       audit_event_id uuid, erased_at timestamptz, restored boolean NOT NULL DEFAULT false)
     ON COMMIT DROP`,
  );
  for (const row of carried) {
    await client.query('INSERT INTO pg_temp.carried_row VALUES ($1, $2, $3, $4, $5, $6, $7)', [
      row.tenant_id,
      row.id,
      row.subject_party_id,
      row.kind,
      row.subject_key_id,
      row.audit_event_id,
      row.erased_at,
    ]);
  }
  await client.query(readFileSync(LEDGER_SQL, 'utf8'));
  const { rowCount } = await client.query('SELECT FROM pg_temp.carried_row WHERE restored');
  await client.query('COMMIT');
  console.log(
    `Put back ${count(rowCount ?? 0, 'erasure', 'erasures')} made since the backup, from ${database}.`,
  );
  const unproven = newer.filter(({ evidenced }) => !evidenced);
  if (unproven.length > 0) {
    console.log(
      `Left out ${count(unproven.length, 'erasure that has', 'erasures that have')} no event in the audit log. Check each in the runbook's way (docs/runbooks/restore.md): ${unproven.map(({ id }) => id).join(', ')}.`,
    );
  }
}

export async function settleRestore(
  env: Env,
  database: string,
  withoutNewer: boolean,
): Promise<void> {
  const restored = restoredName(database);
  await withSuperuser(env, restored, async (client) => {
    await checkPlatformKey(client, env);
    // The newest keys may include a person the older backup does not hold.
    await client.query(
      `DELETE FROM app.subject_key k
        WHERE NOT EXISTS (SELECT FROM party.party p
                           WHERE p.tenant_id = k.tenant_id AND p.id = k.subject_party_id)`,
    );
    await client.query(
      'UPDATE app.restore_mode SET active = true, request_id = $1 WHERE NOT active',
      [randomUUID()],
    );
    const { rowCount } = await client.query(
      `UPDATE pgboss.job SET state = 'cancelled', completed_on = pg_catalog.now()
        WHERE state IN ('created', 'retry', 'active')`,
    );
    console.log(
      `Set restore mode, and cancelled ${count(rowCount ?? 0, 'job', 'jobs')} the backup caught waiting.`,
    );
  });
  await migrateDatabase(env, restored, 'up');
  if (withoutNewer) {
    console.log(`Did not look in ${database} for erasures made since the backup.`);
    return;
  }
  await withSuperuser(env, restored, (client) => carryErasures(env, database, client));
}

/** Returns the name the live database was kept under, or undefined when there was none. */
export async function finishRestore(
  env: Env,
  database: string,
  now: Date = new Date(),
): Promise<string | undefined> {
  const restored = restoredName(database);
  const waiting = await withSuperuser(env, MAINTENANCE_DATABASE, (client) =>
    exists(client, restored),
  );
  // With nothing waiting, an earlier run may have stopped after the swap.
  await checkErasedAgain(env, waiting ? restored : database);
  const kept = waiting ? await swapNames(env, database, now) : undefined;
  await withSuperuser(env, database, (client) =>
    client.query('UPDATE app.restore_mode SET active = false, request_id = NULL'),
  );
  console.log(`Cleared restore mode. ${database} is the restored database.`);
  return kept;
}

/** Refuse a database that is not in restore mode, or that still has a tenant to erase again. */
async function checkErasedAgain(env: Env, database: string): Promise<void> {
  await withSuperuser(env, database, async (client) => {
    const { rows: modes } = await client.query<{ request_id: string }>(
      'SELECT request_id FROM app.restore_mode WHERE active',
    );
    const [mode] = modes;
    if (mode === undefined) {
      throw new Error(`${database} is not in restore mode, so there is no restore to finish.`);
    }
    const { rows } = await client.query<{ id: string }>(
      `SELECT t.id FROM app.tenant t
        WHERE NOT EXISTS (SELECT FROM app.audit_event e
                           WHERE e.tenant_id = t.id AND e.request_id = $1 AND e.action = $2)
        ORDER BY t.id`,
      [mode.request_id, REAPPLIED],
    );
    if (rows.length > 0) {
      throw new Error(
        `Not finished: people have not been erased again in ${rows.map(({ id }) => id).join(', ')}. Run erase-again until it ends with none, then finish.`,
      );
    }
  });
}

/** Both names change together or not at all. Refused while anything is connected to either. */
async function swapNames(env: Env, database: string, now: Date): Promise<string | undefined> {
  return withSuperuser(env, MAINTENANCE_DATABASE, async (client) => {
    const rename = (from: string, to: string) =>
      client.query(
        `ALTER DATABASE ${client.escapeIdentifier(from)} RENAME TO ${client.escapeIdentifier(to)}`,
      );
    const kept = (await exists(client, database)) ? replacedName(database, now) : undefined;
    await client.query('BEGIN');
    if (kept !== undefined) await rename(database, kept);
    await rename(restoredName(database), database);
    await client.query('COMMIT');
    if (kept !== undefined) console.log(`The database it replaced is kept as ${kept}.`);
    return kept;
  });
}

const USAGE =
  'Name one step: prepare [--replace], settle [--without-newer-erasures] or finish (docs/runbooks/restore.md).';

async function main(argv: readonly string[], env: Env): Promise<void> {
  const [step, option, ...rest] = argv;
  const database = readDatabaseName(env, 'TPS_DB_NAME');
  const flag = (name: string): boolean => {
    if (rest.length > 0 || (option !== undefined && option !== name)) throw new Error(USAGE);
    return option === name;
  };
  if (step === 'prepare') await prepareRestore(env, database, flag('--replace'));
  else if (step === 'settle') {
    await settleRestore(env, database, flag('--without-newer-erasures'));
  } else if (step === 'finish' && option === undefined) await finishRestore(env, database);
  else throw new Error(USAGE);
}

if (import.meta.main) {
  main(process.argv.slice(2), process.env).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
