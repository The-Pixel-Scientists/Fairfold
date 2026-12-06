// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The job request expiry against the test database, as app_worker, for two
// tenants: a tenant's job expires its own ready requests past their expiry,
// deletes their output rows, removes their objects and writes one event each;
// it leaves a request not yet due, a request that is not ready, a kept file
// and the other tenant's requests alone, and a repeat finds nothing.

import { createHash, randomUUID } from 'node:crypto';

import { withTenant } from '@pixel-scientists/db';
import type { JobContext } from '@pixel-scientists/db/jobs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import { withClient } from '../../../../../packages/db/test/connect.ts';
import { addFile } from '../../../../../packages/db/test/grants/application-fixtures.ts';
import {
  expiredFailure,
  REQUESTS,
  requestRow,
  withRequestTriggerOff,
} from '../../../../../packages/db/test/job-request/fixtures.ts';
import {
  startJobsTest,
  stopJobsTest,
  type JobsTest,
} from '../../../../../packages/db/test/jobs/helpers.ts';
import {
  addMember,
  asMigratorIn,
  committedIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { jobRequestExpiryHandler, jobRequestExpiryQueue } from './job-request-expiry.ts';

vi.setConfig({ testTimeout: 60_000 });

const DAY_MS = 86_400_000;
let test: JobsTest;
let a: TestTenant;
let b: TestTenant;
let memberA: string;
let memberB: string;
const log = { error: vi.fn(), info: vi.fn() };
const removed: string[] = [];
const removal = {
  head: vi.fn(),
  list: vi.fn(),
  versioned: vi.fn(),
  delete: (key: string) => {
    removed.push(key);
    return Promise.resolve();
  },
};

beforeAll(async () => {
  test = await startJobsTest();
  [a, b] = [await createTestTenant(), await createTestTenant()];
  memberA = await asMigratorIn(a.id, (client) => addMember(client, a));
  memberB = await asMigratorIn(b.id, (client) => addMember(client, b));
}, 30_000);
afterAll(() => stopJobsTest(test));

const context = (): JobContext => ({
  sender: test.workerSender,
  requestId: randomUUID(),
  causingUserId: null,
});

/** Run the tenant's expiry job as the wrapper would, in its transaction. */
const expire = (tenant: TestTenant) =>
  withTenant(test.worker, trustedTenantId(tenant.id), (trx) =>
    jobRequestExpiryHandler({ removal }, log).handle(trx, {
      id: randomUUID(),
      data: { slot: randomUUID() },
      context: context(),
    }),
  );

/** A clean job output that app_worker stored in the tenant, committed. */
function addOutput(tenant: TestTenant, by: string): Promise<string> {
  return withClient('app_worker', (client) =>
    committedIn(client, tenant.id, async (inTenant) => {
      const file = await insertRow(inTenant, 'app.file', {
        tenant_id: tenant.id,
        name: 'subject-access.json',
        content_type: 'application/json',
        size_bytes: 2048,
        created_by: by,
      });
      await inTenant.query(
        "UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3 WHERE id = $1",
        [file, createHash('sha256').update(file).digest(), `clean/${tenant.id}/${file}`],
      );
      return file;
    }),
  );
}

/** A ready request that completed `days` ago, with its 7 days from then. */
function ready(file: string, days: number): Row {
  const completed = new Date(Date.now() - days * DAY_MS);
  return {
    status: 'ready',
    failure_code: null,
    output_file_id: file,
    completed_at: completed,
    expires_at: new Date(completed.getTime() + 7 * DAY_MS),
  };
}

function addRequest(tenant: TestTenant, by: string, outcome: Row = {}): Promise<string> {
  return withRequestTriggerOff(() =>
    asMigratorIn(tenant.id, (client) =>
      insertRow(client, REQUESTS, { ...requestRow(tenant, by), ...outcome }),
    ),
  );
}

/** A request's status, and how many rows its file has, as migrator. */
function stateOf(tenant: TestTenant, request: string, file: string) {
  return asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ status: string; files: number }>(
      `SELECT r.status, (SELECT count(*)::integer FROM app.file f WHERE f.id = $2) AS files
         FROM app.job_request r WHERE r.id = $1`,
      [request, file],
    );
    return rows[0];
  });
}

/** The tenant's expiry events for `request`, as migrator. */
function eventsFor(tenant: TestTenant, request: string) {
  return asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{
      action: string;
      actor_kind: string;
      changes: Record<string, unknown>;
    }>(
      `SELECT action, actor_kind, changes FROM app.audit_event
        WHERE tenant_id = $1 AND entity_id = $2`,
      [tenant.id, request],
    );
    return rows;
  });
}

/** How many expiry events the tenant has, as migrator. */
function expiryEvents(tenant: TestTenant): Promise<number | undefined> {
  return asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM app.audit_event
        WHERE tenant_id = $1 AND action = 'platform.retention.applied'`,
      [tenant.id],
    );
    return rows[0]?.n;
  });
}

describe('the job request expiry job', () => {
  it('is migration 0029’s tenant queue', () => {
    expect(jobRequestExpiryQueue.name).toBe('platform.job_request_expiry');
  });

  it('expires its tenant’s due requests, removes their outputs and records each, and no other tenant’s', async () => {
    removed.length = 0;
    const [dueFile, freshFile, otherFile] = [
      await addOutput(a, memberA),
      await addOutput(a, memberA),
      await addOutput(b, memberB),
    ];
    const due = await addRequest(a, memberA, ready(dueFile, 8));
    const fresh = await addRequest(a, memberA, ready(freshFile, 1));
    const queued = await addRequest(a, memberA);
    const failed = await addRequest(a, memberA, expiredFailure());
    const otherDue = await addRequest(b, memberB, ready(otherFile, 8));
    const kept = await asMigratorIn(a.id, (client) => addFile(client, a, memberA));
    const upload = await addRequest(a, memberA, ready(kept, 8));

    await expire(a);

    expect(await stateOf(a, due, dueFile)).toEqual({ status: 'expired', files: 0 });
    expect(await stateOf(a, fresh, freshFile)).toEqual({ status: 'ready', files: 1 });
    expect(await stateOf(a, queued, dueFile)).toMatchObject({ status: 'queued' });
    expect(await stateOf(a, failed, dueFile)).toMatchObject({ status: 'failed' });
    expect(await stateOf(a, upload, kept)).toEqual({ status: 'expired', files: 1 });
    expect(await stateOf(b, otherDue, otherFile)).toEqual({ status: 'ready', files: 1 });
    expect(removed).toEqual([`clean/${a.id}/${dueFile}`]);

    const [event] = await eventsFor(a, due);
    expect(event).toEqual({
      action: 'platform.retention.applied',
      actor_kind: 'system',
      changes: { 'app.job_request.status': { after: 'expired' } },
    });
    expect(JSON.stringify(event)).not.toMatch(/subject-access|clean\/|\.json/);
    expect(await eventsFor(a, upload)).toHaveLength(1);
    for (const untouched of [fresh, queued, failed]) {
      expect(await eventsFor(a, untouched)).toEqual([]);
    }
    expect(await eventsFor(b, otherDue)).toEqual([]);
  });

  it('finds nothing to do on a repeat, and expires the other tenant’s only in its own job', async () => {
    removed.length = 0;
    const before = await expiryEvents(a);
    await expire(a);
    const after = await expiryEvents(a);
    expect(after).toBe(before);
    expect(removed).toEqual([]);

    const file = await addOutput(b, memberB);
    const request = await addRequest(b, memberB, ready(file, 8));
    await expire(b);
    expect(await stateOf(b, request, file)).toEqual({ status: 'expired', files: 0 });
    // B's job also expires the due request the first test left in B, and nothing of A's.
    expect(removed).toHaveLength(2);
    expect(removed).toContain(`clean/${b.id}/${file}`);
    expect(removed.every((key) => key.startsWith(`clean/${b.id}/`))).toBe(true);
  });

  it('still expires a request when its object cannot be removed', async () => {
    const file = await addOutput(a, memberA);
    const request = await addRequest(a, memberA, ready(file, 8));
    const failing = { ...removal, delete: () => Promise.reject(new Error('storage is down')) };
    await withTenant(test.worker, trustedTenantId(a.id), (trx) =>
      jobRequestExpiryHandler({ removal: failing }, log).handle(trx, {
        id: randomUUID(),
        data: { slot: randomUUID() },
        context: context(),
      }),
    );
    expect(await stateOf(a, request, file)).toEqual({ status: 'expired', files: 0 });
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'internal' }),
      'An expired output was not removed.',
    );
  });
});
