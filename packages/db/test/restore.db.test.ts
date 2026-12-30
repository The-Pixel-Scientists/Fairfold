// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The database's part of a restore (restore.ts), with a real pg_dump and
// pg_restore run inside the development PostgreSQL container, as
// erasure-ledger/restore-dump.test.ts runs them. The "live" database is
// a copy of the test database, so the restore can rename it. It connects as
// the superuser, so it runs in the db-admin project (`pnpm test:db`).

import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { keyEncryptionKeys, wrapKey } from '../src/subject-keys.ts';
import { withSuperuser } from '../scripts/db.ts';
import { finishRestore, prepareRestore, restoredName, settleRestore } from '../scripts/restore.ts';
import { MAINTENANCE_DATABASE, readDatabaseName } from '../scripts/settings.ts';

const COMPOSE_FILE = resolve(import.meta.dirname, '../../../infra/compose/compose.dev.yaml');
const testDatabase = readDatabaseName(process.env, 'TPS_TEST_DB_NAME');
const live = `${testDatabase}_${randomBytes(4).toString('hex')}`;
const restored = restoredName(live);
const dump = `/tmp/${live}.dump`;
const kept = `${live}_before_20261224t031500`;
const NOW = new Date('2026-12-24T03:15:00Z');

const KEK = randomBytes(32).toString('base64url');
const env = { ...process.env, TPS_SUBJECT_KEK: KEK, TPS_SUBJECT_KEK_FILE: undefined };

/** Owners, access rights and policies: everything a restore must bring back beside the rows. */
const RIGHTS = `
  SELECT 'function ' || p.oid::regprocedure || ' ' || proowner::regrole || ' ' || COALESCE(proacl::text, '') AS line
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname !~ '^pg_|^information_schema$'
  UNION ALL
  SELECT 'relation ' || c.oid::regclass || ' ' || relowner::regrole || ' ' || COALESCE(relacl::text, '')
         || relrowsecurity || relforcerowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname !~ '^pg_|^information_schema$'
  UNION ALL
  SELECT 'column ' || attrelid::regclass || '.' || attname || ' ' || attacl::text
    FROM pg_attribute WHERE attacl IS NOT NULL AND attrelid::regclass::text !~ '^pg_'
  UNION ALL
  SELECT 'schema ' || nspname || ' ' || nspowner::regrole || ' ' || COALESCE(nspacl::text, '')
    FROM pg_namespace WHERE nspname !~ '^pg_|^information_schema$'
  UNION ALL
  SELECT 'policy ' || tablename || '.' || policyname || ' ' || roles::text || COALESCE(qual, '')
         || COALESCE(with_check, '')
    FROM pg_policies
  ORDER BY line`;

function inContainer(script: string, ...args: readonly string[]): void {
  execFileSync(
    'docker',
    ['compose', '-f', COMPOSE_FILE, 'exec', '-T', 'postgres', 'sh', '-c', script, 'sh', ...args],
    { encoding: 'utf8', stdio: 'pipe' },
  );
}

const rows = <T extends pg.QueryResultRow>(
  database: string,
  sql: string,
  values: unknown[] = [],
): Promise<T[]> =>
  withSuperuser(env, database, async (client) => (await client.query<T>(sql, values)).rows);

const inTenant = (
  database: string,
  tenant: string,
  work: (client: pg.Client) => Promise<unknown>,
) =>
  withSuperuser(env, database, async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant]);
    await work(client);
    await client.query('COMMIT');
  });

const tenant = randomUUID();
const other = randomUUID();
const newTenant = randomUUID();
const person = randomUUID();
/** Erased in Case Management alone, whose ledger row names the client there. */
const client = randomUUID();
const unproven = randomUUID();
let output: string[];

/** A person the live database erased after the backup, as app.erasure_ledger and the audit log hold it. */
const eraseLater = (
  inThe: string,
  id: string,
  kind = 'party_erased',
  event = 'party.party.erased',
) =>
  inTenant(live, inThe, async (client) => {
    const { rows: events } = await client.query<{ id: string }>(
      `INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type, entity_id,
                                    changes, reach_record_type, reach_record_id)
       VALUES ($1, $2, 'system', $4, $5, $3, '{}', $6, $7) RETURNING id`,
      [
        inThe,
        randomUUID(),
        id,
        event,
        event.split('.', 2).join('.'),
        // An event about a case names it, so only those who reach the case see it.
        ...(event === 'cases.case.erased' ? ['cases.case', id] : [null, null]),
      ],
    );
    await client.query(
      `INSERT INTO app.erasure_ledger (tenant_id, subject_party_id, kind, audit_event_id)
       VALUES ($1, $2, $4, $3) ON CONFLICT DO NOTHING`,
      [inThe, id, events[0]?.id, kind],
    );
  });

const addTenant = (id: string) =>
  inTenant(live, id, (client) =>
    client.query('INSERT INTO app.tenant (id, slug, name) VALUES ($1, $2, $3)', [
      id,
      `restore-${id.slice(0, 8)}`,
      'Synthetic trust',
    ]),
  );

/** What erase-again.ts writes for a tenant once every tool is done. */
const erasedAgain = (id: string, requestId: string) =>
  inTenant(restored, id, (client) =>
    client.query(
      `INSERT INTO app.audit_event (tenant_id, request_id, actor_kind, action, entity_type, entity_id, changes)
       VALUES ($1, $2, 'operator', 'platform.erasure.reapplied', 'platform.erasure', $1, '{}')`,
      [id, requestId],
    ),
  );

describe('restoring a backup beside the live database', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    await withSuperuser(env, MAINTENANCE_DATABASE, (client) =>
      client.query(`CREATE DATABASE ${live} OWNER migrator TEMPLATE ${testDatabase}`),
    );
    // Other tests' rows would only make the counts below depend on them.
    await withSuperuser(env, live, async (client) => {
      const { rows: tables } = await client.query<{ name: string }>(
        `SELECT DISTINCT c.oid::regclass::text AS name FROM pg_class c
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
          WHERE c.relkind = 'r'`,
      );
      await client.query('SET session_replication_role = replica');
      for (const { name } of tables) await client.query(`DELETE FROM ${name}`);
      // A session names its tenant in a column of another name.
      await client.query('DELETE FROM auth.session');
      await client.query('DELETE FROM app.tenant');
      await client.query('DELETE FROM pgboss.job');
    });
    await addTenant(tenant);
    await addTenant(other);
    await inTenant(live, tenant, async (client) => {
      await client.query(
        `INSERT INTO party.party (id, tenant_id, kind) VALUES ($1, $2, 'person')`,
        [person, tenant],
      );
      const keys = keyEncryptionKeys(1, KEK);
      await client.query(
        `INSERT INTO app.subject_key (tenant_id, subject_party_id, wrapped_key, kek_version)
         VALUES ($1, $2, $3, 1)`,
        [tenant, person, wrapKey(keys, tenant, person, randomBytes(32))],
      );
      const send = `INSERT INTO pgboss.job (name, data, dead_letter)
        SELECT q.name, pg_catalog.jsonb_build_object('tenantId', $1::text), q.dead_letter
          FROM pgboss.queue q WHERE q.name = 'platform.file_scan'`;
      await client.query(send, [tenant]);
      await client.query("UPDATE pgboss.job SET state = 'completed'");
      await client.query(send, [tenant]);
    });
    inContainer('pg_dump --format=custom -U "$POSTGRES_USER" -d "$1" -f "$2"', live, dump);
    // Since the backup: two erasures, one with nothing in the audit log, and a new organisation's.
    await eraseLater(tenant, person);
    await eraseLater(tenant, client, 'case_client_erased', 'cases.case.erased');
    await inTenant(live, tenant, (client) =>
      client.query(
        `INSERT INTO app.erasure_ledger (id, tenant_id, subject_party_id, kind, audit_event_id)
         VALUES ($1, $2, $3, 'party_erased', $4)`,
        [unproven, tenant, randomUUID(), randomUUID()],
      ),
    );
    await addTenant(newTenant);
    await eraseLater(newTenant, randomUUID());
  }, 120_000);

  beforeEach(() => {
    output = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void output.push(line));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    inContainer('rm -f "$1"', dump);
    await withSuperuser(env, MAINTENANCE_DATABASE, async (client) => {
      for (const name of [live, restored, kept]) {
        await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      }
    });
  }, 60_000);

  it('refuses to start over a live install unless told to, or while anything is connected', async () => {
    await expect(prepareRestore(env, live, false)).rejects.toThrow(
      'already holds 3 organisations. Add --replace',
    );
    await withSuperuser(env, live, async () => {
      await expect(prepareRestore(env, live, true)).rejects.toThrow('Stop every service first');
    });
    await expect(finishRestore(env, live)).rejects.toThrow('there is no restore to finish');
  });

  it('brings back every owner and access right with the rows', async () => {
    await prepareRestore(env, live, true);
    inContainer(
      `pg_restore --list "$2" | grep -v -E ' (SCHEMA - ext|EXTENSION - pg_trgm|COMMENT - EXTENSION pg_trgm) ' > "$2.list"
       pg_restore -U "$POSTGRES_USER" --exit-on-error --use-list="$2.list" -d "$1" "$2" && rm "$2.list"`,
      restored,
      dump,
    );
    expect(await rows(restored, RIGHTS)).toEqual(await rows(live, RIGHTS));
    // Not settled, so not in restore mode: it cannot take the live name.
    await expect(finishRestore(env, live)).rejects.toThrow('there is no restore to finish');
  });

  it("refuses another install's secrets", async () => {
    const wrong = { ...env, TPS_SUBJECT_KEK: randomBytes(32).toString('base64url') };
    await expect(settleRestore(wrong, live, false)).rejects.toThrow(
      'The secrets here are not the ones this backup was made with',
    );
  });

  it('cancels waiting jobs and puts back the erasures made since the backup', async () => {
    await settleRestore(env, live, false);
    expect(output).toEqual([
      'Set restore mode, and cancelled 1 job the backup caught waiting.',
      'No pending migrations.',
      `Put back 2 erasures made since the backup, from ${live}.`,
      expect.stringContaining(`Left out 1 erasure that has no event in the audit log.`),
    ]);
    expect(output[3]).toContain(unproven);
    expect(await rows(restored, 'SELECT state FROM pgboss.job ORDER BY state')).toEqual([
      { state: 'completed' },
      { state: 'cancelled' },
    ]);
    expect(
      await rows(
        restored,
        'SELECT tenant_id, subject_party_id, kind FROM app.erasure_ledger ORDER BY kind DESC',
      ),
    ).toEqual([
      { tenant_id: tenant, subject_party_id: person, kind: 'party_erased' },
      { tenant_id: tenant, subject_party_id: client, kind: 'case_client_erased' },
    ]);
    // A run after one that failed part way finds nothing more to do.
    output = [];
    await settleRestore(env, live, false);
    expect(output[2]).toBe(`Put back 0 erasures made since the backup, from ${live}.`);
  });

  it('swaps the databases only once every organisation has been erased again', async () => {
    const [mode] = await rows<{ request_id: string }>(
      restored,
      'SELECT request_id FROM app.restore_mode WHERE active',
    );
    const requestId = mode?.request_id ?? '';
    await erasedAgain(tenant, requestId);
    await erasedAgain(other, randomUUID());
    await expect(finishRestore(env, live, NOW)).rejects.toThrow(
      `people have not been erased again in ${other}.`,
    );
    expect(await rows(live, 'SELECT FROM app.tenant')).toHaveLength(3);

    await erasedAgain(other, requestId);
    expect(await finishRestore(env, live, NOW)).toBe(kept);
    expect(await rows(live, 'SELECT id FROM app.tenant')).toHaveLength(2);
    expect(await rows(live, 'SELECT active, request_id FROM app.restore_mode')).toEqual([
      { active: false, request_id: null },
    ]);
    expect(await rows(kept, 'SELECT id FROM app.tenant')).toHaveLength(3);
    await expect(finishRestore(env, live)).rejects.toThrow('there is no restore to finish');
  });
});
