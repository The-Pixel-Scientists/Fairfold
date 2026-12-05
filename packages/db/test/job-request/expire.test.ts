// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.expire_job_request() (migration 0122, ADR 0009): only app_worker may
// call it, in a tenant, and only on a ready request of that tenant past its
// expiry. The request becomes expired, its job output row goes and its
// storage key comes back. Anything else is refused and changes nothing; a
// file that is not a job output, or that another request or record holds,
// stays. app_worker can no longer delete a ready request.

import { createHash, randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { callAs } from '../erasure/fixtures.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { runRow } from '../insight/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  committedIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { expiredFailure, REQUESTS, requestRow, withRequestTriggerOff } from './fixtures.ts';

const EXPIRE = 'SELECT app.expire_job_request($1) AS storage_key';
const DAY_MS = 86_400_000;

let tenant: TestTenant;
let other: TestTenant;
let member: string;
let stranger: string;
beforeAll(async () => {
  [tenant, other] = [await createTestTenant(), await createTestTenant()];
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
  stranger = await asMigratorIn(other.id, (client) => addMember(client, other));
}, 30_000);

/** A clean job output that app_worker stored in `owner`'s tenant, committed. */
function addOutput(owner: TestTenant, by: string): Promise<string> {
  return withClient('app_worker', (client) =>
    committedIn(client, owner.id, async (inTenant) => {
      const file = await insertRow(inTenant, 'app.file', {
        tenant_id: owner.id,
        name: 'subject-access.json',
        content_type: 'application/json',
        size_bytes: 2048,
        created_by: by,
      });
      await inTenant.query(
        "UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3 WHERE id = $1",
        [file, createHash('sha256').update(file).digest(), `clean/${owner.id}/${file}`],
      );
      return file;
    }),
  );
}

/** A ready request's outcome and times, completed `days` ago. */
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

/** The outcome and times of a request that expired yesterday, its output gone. */
const expired = (): Row => ({ ...expiredFailure(), status: 'expired', failure_code: null });

/** A request with `outcome`, added by migrator with the trigger off. */
function addRequest(owner: TestTenant, by: string, outcome: Row): Promise<string> {
  return withRequestTriggerOff(() =>
    asMigratorIn(owner.id, (client) =>
      insertRow(client, REQUESTS, { ...requestRow(owner, by), ...outcome }),
    ),
  );
}

/** The request's status and output, and how many rows `file` has, as migrator. */
function stateOf(owner: TestTenant, request: string, file: string) {
  return asMigratorIn(owner.id, async (client) => {
    const { rows } = await client.query<Row>(
      `SELECT r.status, r.output_file_id,
              (SELECT count(*)::integer FROM app.file f WHERE f.id = $2) AS files
         FROM app.job_request r WHERE r.id = $1`,
      [request, file],
    );
    return rows[0];
  });
}

const expire = (on: TestTenant | undefined, request: string) =>
  callAs('app_worker', on, EXPIRE, [request]);

describe('app.expire_job_request', { timeout: 60_000 }, () => {
  it.each(['app_api', 'app_auth', 'app_queue'] as const)('cannot be called by %s', async (role) => {
    expect((await callAs(role, tenant, EXPIRE, [randomUUID()])).code).toBe('42501');
  });

  it('needs a tenant', async () => {
    expect((await expire(undefined, randomUUID())).code).toBe('55000');
  });

  it('expires a ready request past its expiry, deletes its output row and returns its key, once', async () => {
    const file = await addOutput(tenant, member);
    const request = await addRequest(tenant, member, ready(file, 8));
    expect((await expire(tenant, request)).row).toEqual({
      storage_key: `clean/${tenant.id}/${file}`,
    });
    expect(await stateOf(tenant, request, file)).toEqual({
      status: 'expired',
      output_file_id: null,
      files: 0,
    });
    expect((await expire(tenant, request)).code).toBe('55000');
  });

  it.each([
    ['ready but not yet due', 'ready', (file: string) => ready(file, 1)],
    ['queued', 'queued', () => ({})],
    ['running', 'running', () => ({ status: 'running' })],
    ['failed', 'failed', () => expiredFailure()],
    ['already expired', 'expired', expired],
  ])('refuses a request %s, and changes nothing', async (_, status, outcome) => {
    const file = await addOutput(tenant, member);
    const request = await addRequest(tenant, member, outcome(file));
    const before = await stateOf(tenant, request, file);
    expect(before).toMatchObject({ status, files: 1 });
    expect((await expire(tenant, request)).code).toBe('55000');
    expect(await stateOf(tenant, request, file)).toEqual(before);
  });

  it("refuses another tenant's request as not found, and changes nothing", async () => {
    const file = await addOutput(other, stranger);
    const request = await addRequest(other, stranger, ready(file, 8));
    expect((await expire(tenant, request)).code).toBe('P0002');
    expect((await expire(tenant, randomUUID())).code).toBe('P0002');
    expect(await stateOf(other, request, file)).toEqual({
      status: 'ready',
      output_file_id: file,
      files: 1,
    });
    expect((await expire(other, request)).row).toEqual({
      storage_key: `clean/${other.id}/${file}`,
    });
  });

  it('keeps an uploaded file that a request names as its output', async () => {
    const upload = await asMigratorIn(tenant.id, (client) => addFile(client, tenant, member));
    const request = await addRequest(tenant, member, ready(upload, 8));
    expect((await expire(tenant, request)).row).toEqual({ storage_key: null });
    expect(await stateOf(tenant, request, upload)).toMatchObject({ status: 'expired', files: 1 });
  });

  it('keeps a job output that another request names', async () => {
    const file = await addOutput(tenant, member);
    const due = await addRequest(tenant, member, ready(file, 8));
    const live = await addRequest(tenant, member, ready(file, 1));
    expect((await expire(tenant, due)).row).toEqual({ storage_key: null });
    expect(await stateOf(tenant, live, file)).toEqual({
      status: 'ready',
      output_file_id: file,
      files: 1,
    });
  });

  it('keeps a job output that a record has linked', async () => {
    const file = await addOutput(tenant, member);
    const run = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'insight.publication_run', runRow(tenant, member)),
    );
    await withClient('app_worker', (client) =>
      committedIn(client, tenant.id, (inTenant) =>
        inTenant.query(
          "UPDATE insight.publication_run SET state = 'prepared', output_file_id = $2 WHERE id = $1",
          [run, file],
        ),
      ),
    );
    const request = await addRequest(tenant, member, ready(file, 8));
    expect((await expire(tenant, request)).row).toEqual({ storage_key: null });
    expect(await stateOf(tenant, request, file)).toMatchObject({ status: 'expired', files: 1 });
  });

  it('leaves app_worker no delete of a ready request, even past its expiry', async () => {
    const file = await addOutput(tenant, member);
    const request = await addRequest(tenant, member, ready(file, 8));
    const remove = () =>
      asRoleIn('app_worker', tenant.id, async (client) => {
        const result = await client.query('DELETE FROM app.job_request WHERE id = $1', [request]);
        return result.rowCount;
      });
    expect(await remove()).toBe(0);
    expect((await expire(tenant, request)).row).toEqual({
      storage_key: `clean/${tenant.id}/${file}`,
    });
    expect(await remove()).toBe(1);
  });
});
