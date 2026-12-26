// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The publication preparation job's queue and output (migration 0118): the
// queue is a tenant queue with its dead-letter queue; app_worker stores a
// job's output in its own tenant only, as JSON or plain text, records the
// verdict on it, and a run takes it; the database marks it a job's output
// from the role; neither app_api nor app_worker records a verdict on the
// other's file; and the rollback refuses while an output exists, even one
// that row-level security hides from migrator.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { withClient } from '../connect.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addFile } from '../grants/application-fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  committedIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addInsightParts, runRow } from './fixtures.ts';

const QUEUE = 'insight.publication_prepare';
const HASH = createHash('sha256').update('Synthetic grants 2026').digest();

const outputRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: '360giving-grants.json',
  content_type: 'application/json',
  size_bytes: 2048,
  created_by: member,
  ...change,
});

/** Run `work` as app_worker with `tenant` set, and commit it. */
const asWorkerCommitted = <T>(tenant: TestTenant, work: (client: pg.ClientBase) => Promise<T>) =>
  withClient('app_worker', (client) => committedIn(client, tenant.id, work));

/** A pending output app_worker added and committed, with a new tenant and member. */
async function pendingOutput(): Promise<{ tenant: TestTenant; member: string; file: string }> {
  const tenant = await createTestTenant();
  const member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
  const file = await asWorkerCommitted(tenant, (client) =>
    insertRow(client, 'app.file', outputRow(tenant, member)),
  );
  return { tenant, member, file };
}

const verdict = (client: pg.ClientBase, tenant: TestTenant, file: string) =>
  outcome(
    client,
    "UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3 WHERE id = $1",
    [file, HASH, `clean/${tenant.id}/${file}`],
  );

describe('the publication preparation queue', () => {
  it('is a tenant queue with a dead-letter queue of its kind', () =>
    withClient('migrator', async (client) => {
      const { rows } = await client.query<{ name: string; kind: string; dead_letter: string }>(
        `SELECT r.name, r.kind, q.dead_letter
           FROM app.job_queue r JOIN pgboss.queue q ON q.name = r.name
          WHERE r.name LIKE 'insight.publication%' ORDER BY r.name`,
      );
      expect(rows).toEqual([
        { name: QUEUE, kind: 'tenant', dead_letter: `${QUEUE}.dead` },
        { name: `${QUEUE}.dead`, kind: 'tenant', dead_letter: null },
      ]);
    }));
});

describe("a job's output in app.file", { timeout: 60_000 }, () => {
  it("keeps each tenant's outputs from every other tenant, app_worker's insert included", () =>
    expectCrossTenantDenial(
      'app.file',
      async (client, tenant) => outputRow(tenant, await addMember(client, tenant)),
      (tenant, row) => asWorkerCommitted(tenant, (client) => insertRow(client, 'app.file', row)),
    ));

  it('is stored by app_worker, recorded clean by it, and taken and linked by a run', async () => {
    const tenant = await createTestTenant();
    const { member } = await asMigratorIn(tenant.id, (client) => addInsightParts(client, tenant));
    const run = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'insight.publication_run', runRow(tenant, member)),
    );
    const file = await asWorkerCommitted(tenant, async (client) => {
      const id = await insertRow(client, 'app.file', outputRow(tenant, member));
      await client.query(
        `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3, scan_version = 1
          WHERE id = $1`,
        [id, HASH, `clean/${tenant.id}/${id}`],
      );
      await client.query(
        "UPDATE insight.publication_run SET state = 'prepared', output_file_id = $2 WHERE id = $1",
        [run, id],
      );
      return id;
    });
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query(
        `SELECT job_output, scan_state, scanned_at IS NOT NULL AS scanned,
                linked_at IS NOT NULL AS linked, created_by, updated_by
           FROM app.file WHERE id = $1`,
        [file],
      ),
    );
    expect(rows).toEqual([
      {
        job_output: true,
        scan_state: 'clean',
        scanned: true,
        linked: true,
        created_by: member,
        updated_by: null,
      },
    ]);
  });

  it('is marked from the role alone, with the types each kind of file may have', async () => {
    const tenant = await createTestTenant();
    const member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
    const attempt = (role: 'app_api' | 'app_worker', change: Row) =>
      asRoleIn(role, tenant.id, (client) => {
        const { text, values } = insertStatement(
          client,
          'app.file',
          outputRow(tenant, member, change),
        );
        return outcome(client, text, values);
      });

    expect(await attempt('app_worker', {})).toBe('ok');
    expect(await attempt('app_worker', { name: 'note.txt', content_type: 'text/plain' })).toBe(
      'ok',
    );
    // A board pack.
    expect(await attempt('app_worker', { name: 'pack.pdf', content_type: 'application/pdf' })).toBe(
      'ok',
    );
    expect(await attempt('app_worker', { content_type: 'text/html' })).toBe('23514');
    expect(await attempt('app_api', {})).toBe('23514');
    expect(await attempt('app_api', { content_type: 'text/plain' })).toBe('23514');
    for (const column of [
      'job_output',
      'id',
      'scan_state',
      'sha256',
      'storage_key',
      'updated_by',
    ]) {
      const value = { job_output: false, scan_state: 'clean', sha256: HASH }[column] ?? null;
      expect(await attempt('app_worker', { [column]: value }), column).toBe('42501');
    }

    const marked = await asMigratorIn(tenant.id, async (client) => {
      const id = await insertRow(client, 'app.file', {
        ...outputRow(tenant, member, { name: 'Accounts.pdf', content_type: 'application/pdf' }),
        job_output: true,
      });
      const { rows } = await client.query<{ job_output: boolean }>(
        'SELECT job_output FROM app.file WHERE id = $1',
        [id],
      );
      return rows[0]?.job_output;
    });
    expect(marked).toBe(false);
  });

  it("takes a verdict from app_worker on its own output only, never on an upload's", async () => {
    const { tenant, member, file } = await pendingOutput();
    const upload = await asMigratorIn(tenant.id, (client) =>
      addFile(client, tenant, member, 'pending'),
    );

    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await verdict(client, tenant, file)).toBe('55000');
      expect(await verdict(client, tenant, upload)).toBe('ok');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await verdict(client, tenant, upload)).toBe('55000');
      expect(
        await outcome(client, "UPDATE app.file SET scan_state = 'error' WHERE id = $1", [upload]),
      ).toBe('55000');
      expect(await outcome(client, 'UPDATE app.file SET job_output = false')).toBe('42501');
      expect(await verdict(client, tenant, file)).toBe('ok');
    });
    await asRoleIn('migrator', tenant.id, async (client) => {
      expect(await outcome(client, 'UPDATE app.file SET job_output = NOT job_output')).toBe(
        '23514',
      );
    });
  });

  it('leaves migration 0118 unable to roll back while an output exists', async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0118_insight_publication_queue', 'down.sql'),
      'utf8',
    );
    await pendingOutput();
    const other = await createTestTenant();
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        "Migration 0118 cannot be rolled back while app.file holds a job's output",
      );
    });
  });
});
