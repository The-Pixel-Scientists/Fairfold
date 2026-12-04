// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The audit log export job against the test database, as app_worker in a
// tenant's transaction (ADR 0009, ADR 0032, ADR 0037): the file holds the
// tenant's events and no other tenant's, the requester's permissions are
// resolved when the job runs (so a monitoring event is left out unless they
// still hold the disclose permission, and a requester who lost the audit
// permission gets a failure code and no file), the making of the file is
// audited (a refusal too, with its code), and a repeat delivery makes no
// second file.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { startJobSender, stopJobSender, type JobSender } from '@pixel-scientists/db/jobs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import type { Verdict } from '../files/clamd.ts';
import { jobOutputs } from '../files/job-output.ts';
import { AUDIT_EXPORT_FIELD_IDS } from './rows.ts';
import { auditLogExportJob } from './export-job.ts';

interface Member {
  readonly membershipId: string;
  readonly tenant: TestTenant;
}

interface Request {
  readonly status: string;
  readonly failure_code: string | null;
  readonly output_file_id: string | null;
}

const objects = new Map<string, Uint8Array>();
const outputs = jobOutputs({
  storage: {
    put: (key, bytes) => {
      objects.set(key, bytes);
      return Promise.resolve();
    },
  },
  scan: () => Promise.resolve<Verdict>('clean'),
  version: () => Promise.resolve(100),
});

const settings = databaseSettings('app_worker', 4);
const worker = createDatabase<unknown>({
  host: settings.host,
  port: settings.port,
  database: settings.database,
  password: settings.password,
  role: 'app_worker',
  maxConnections: 4,
  applicationName: 'tps-api-tests',
});
let sender: JobSender;

let tenantA: TestTenant;
let tenantB: TestTenant;
let adminA: Member;
let discloserA: Member;
let adminB: Member;

const ADMIN = ['tenant_admin'];
const DISCLOSER = ['tenant_admin', 'data_protection_lead'];

async function addMember(tenant: TestTenant, roles: readonly string[]): Promise<Member> {
  const userId = await createTestUser();
  const membershipId = await asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.membership', { tenant_id: tenant.id, user_id: userId, roles }),
  );
  return { membershipId, tenant };
}

const record = (tenant: TestTenant, action: string, entityId: string) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.audit_event', {
      tenant_id: tenant.id,
      request_id: randomUUID(),
      actor_kind: 'system',
      action,
      entity_type: action.slice(0, action.lastIndexOf('.')),
      entity_id: entityId,
      changes: JSON.stringify({}),
    }),
  );

const rowsOf = <T extends object>(tenant: TestTenant, text: string, values: unknown[] = []) =>
  asMigratorIn(tenant.id, async (client) => (await client.query<T>(text, values)).rows);

/** A request as the route leaves it: queued, by the member, under the export permission. */
const requested = (member: Member, filters: Record<string, string> = {}) =>
  asMigratorIn(member.tenant.id, (client) =>
    insertRow(client, 'app.job_request', {
      tenant_id: member.tenant.id,
      kind: 'audit_log_export',
      requested_by: member.membershipId,
      permission: 'platform.audit.export',
      filters: JSON.stringify(filters),
      field_ids: [...AUDIT_EXPORT_FIELD_IDS],
      output_sensitivity: 'personal',
      request_id: randomUUID(),
    }),
  );

/** The job, as the worker's wrapper runs it: in the tenant, as app_worker. */
const runJob = (tenant: TestTenant, requestId: string, causing: Member | null = null) =>
  withTenant(worker, trustedTenantId(tenant.id), (trx) =>
    auditLogExportJob(outputs).handler(trx, {
      id: randomUUID(),
      data: { jobRequest: requestId },
      context: {
        sender,
        requestId: randomUUID(),
        causingUserId: causing?.membershipId ?? null,
      },
    }),
  );

const requestOf = (tenant: TestTenant, id: string) =>
  rowsOf<Request>(
    tenant,
    'SELECT status, failure_code, output_file_id FROM app.job_request WHERE id = $1',
    [id],
  ).then((rows) => rows[0]);

/** The rows of the stored file, as the action codes they hold. */
function actionsIn(tenant: TestTenant, fileId: string | null | undefined): string[] {
  const bytes = [...objects].find(([key]) => key === `clean/${tenant.id}/${fileId}`)?.[1];
  if (bytes === undefined) throw new Error('No file was stored.');
  return new TextDecoder()
    .decode(bytes)
    .split('\r\n')
    .slice(1)
    .filter((line) => line !== '')
    .map((line) => line.split(',')[5] ?? '');
}

const filesIn = (tenant: TestTenant) => rowsOf(tenant, 'SELECT id FROM app.file');

beforeAll(async () => {
  sender = await startJobSender(worker, () => undefined);
  [tenantA, tenantB] = await Promise.all([createTestTenant(), createTestTenant()]);
  [adminA, discloserA, adminB] = await Promise.all([
    addMember(tenantA, ADMIN),
    addMember(tenantA, DISCLOSER),
    addMember(tenantB, ADMIN),
  ]);
  await record(tenantA, 'platform.tenant.updated', randomUUID());
  await record(tenantA, 'grants.monitoring.saved', randomUUID());
  await record(tenantA, 'grants.decision.released', randomUUID());
  await record(tenantB, 'platform.theme.changed', randomUUID());
  await record(tenantB, 'grants.monitoring.withdrawn', randomUUID());
}, 60_000);

afterAll(async () => {
  await stopJobSender(sender);
  await worker.destroy();
});

describe('the file', () => {
  it('holds the tenant’s events and no other tenant’s, and the request becomes ready', async () => {
    const requestId = await requested(adminA);

    await runJob(tenantA, requestId, adminA);

    const request = await requestOf(tenantA, requestId);
    expect(request).toMatchObject({ status: 'ready', failure_code: null });
    const actions = actionsIn(tenantA, request?.output_file_id);
    expect(actions).toEqual(
      expect.arrayContaining(['platform.tenant.updated', 'grants.decision.released']),
    );
    expect(actions).not.toContain('platform.theme.changed');
    expect(actions).not.toContain('grants.monitoring.withdrawn');
    const [file] = await rowsOf<{ created_by: string; content_type: string; scan_state: string }>(
      tenantA,
      'SELECT created_by, content_type, scan_state FROM app.file WHERE id = $1',
      [request?.output_file_id],
    );
    expect(file).toEqual({
      created_by: adminA.membershipId,
      content_type: 'text/plain',
      scan_state: 'clean',
    });
  });

  it('applies the filters the request holds', async () => {
    const requestId = await requested(adminA, { module: 'platform' });

    await runJob(tenantA, requestId, adminA);

    const actions = actionsIn(tenantA, (await requestOf(tenantA, requestId))?.output_file_id);
    expect(actions).toContain('platform.tenant.updated');
    expect(actions).not.toContain('grants.decision.released');
  });

  it('is recorded as a sensitive read by the job, for the member who asked', async () => {
    const requestId = await requested(adminA);
    await runJob(tenantA, requestId, adminA);

    const request = await requestOf(tenantA, requestId);
    const events = await rowsOf<{
      actor_kind: string;
      actor_id: string | null;
      origin_membership_id: string | null;
      changes: Record<string, { after?: unknown }>;
    }>(
      tenantA,
      `SELECT actor_kind, actor_id, origin_membership_id, changes FROM app.audit_event
        WHERE action = 'platform.audit_log.exported' AND entity_id = $1`,
      [requestId],
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor_kind: 'system',
      actor_id: null,
      origin_membership_id: adminA.membershipId,
    });
    expect(events[0]?.changes['app.file.id']?.after).toBe(request?.output_file_id);
  });
});

/** A refused request leaves one event holding the code and no file id. */
async function expectFailureEvent(requestId: string, code: string): Promise<void> {
  const events = await rowsOf<{ changes: Record<string, { after?: unknown }> }>(
    tenantA,
    "SELECT changes FROM app.audit_event WHERE action = 'platform.audit_log.exported' AND entity_id = $1",
    [requestId],
  );
  expect(events).toHaveLength(1);
  expect(events[0]?.changes).toEqual({ 'app.job_request.failure_code': { after: code } });
}

describe('the requester’s permissions when the job runs', () => {
  it('leaves monitoring events out for one without grants.monitoring.disclose', async () => {
    const requestId = await requested(adminA);
    await runJob(tenantA, requestId, adminA);

    const actions = actionsIn(tenantA, (await requestOf(tenantA, requestId))?.output_file_id);
    expect(actions).toContain('grants.decision.released');
    expect(actions).not.toContain('grants.monitoring.saved');
  });

  it('keeps them for one who holds it, and nothing else changes', async () => {
    const requestId = await requested(discloserA);
    await runJob(tenantA, requestId, discloserA);

    const actions = actionsIn(tenantA, (await requestOf(tenantA, requestId))?.output_file_id);
    expect(actions).toEqual(
      expect.arrayContaining(['grants.monitoring.saved', 'grants.decision.released']),
    );
  });

  it('uses the permissions held now, not those held when the request was made', async () => {
    const lead = await addMember(tenantA, DISCLOSER);
    const requestId = await requested(lead);
    await asMigratorIn(tenantA.id, (client) =>
      client.query('UPDATE app.membership SET roles = $2 WHERE id = $1', [
        lead.membershipId,
        ADMIN,
      ]),
    );

    await runJob(tenantA, requestId, lead);

    const actions = actionsIn(tenantA, (await requestOf(tenantA, requestId))?.output_file_id);
    expect(actions).not.toContain('grants.monitoring.saved');
  });

  it('gives a failure code and no file to one who lost the audit permission', async () => {
    const lost = await addMember(tenantA, ADMIN);
    const requestId = await requested(lost);
    const before = (await filesIn(tenantA)).length;
    await asMigratorIn(tenantA.id, (client) =>
      client.query('UPDATE app.membership SET roles = $2 WHERE id = $1', [
        lost.membershipId,
        ['programme_manager'],
      ]),
    );

    await runJob(tenantA, requestId, lost);

    expect(await requestOf(tenantA, requestId)).toEqual({
      status: 'failed',
      failure_code: 'precondition_failed',
      output_file_id: null,
    });
    expect(await filesIn(tenantA)).toHaveLength(before);
    await expectFailureEvent(requestId, 'precondition_failed');
  });

  it('gives a failure code and no file to one who is no longer an active member', async () => {
    const gone = await addMember(tenantA, ADMIN);
    const requestId = await requested(gone);
    await asMigratorIn(tenantA.id, (client) =>
      client.query("UPDATE app.membership SET status = 'suspended' WHERE id = $1", [
        gone.membershipId,
      ]),
    );

    await runJob(tenantA, requestId, gone);

    expect(await requestOf(tenantA, requestId)).toMatchObject({
      status: 'failed',
      failure_code: 'precondition_failed',
      output_file_id: null,
    });
    await expectFailureEvent(requestId, 'precondition_failed');
  });
});

describe('what the job refuses or leaves alone', () => {
  it('ends a request with filters it does not know as invalid, with no file', async () => {
    const requestId = await requested(adminA, { colour: 'blue' });

    await runJob(tenantA, requestId, adminA);

    expect(await requestOf(tenantA, requestId)).toMatchObject({
      status: 'failed',
      failure_code: 'invalid_payload',
      output_file_id: null,
    });
    await expectFailureEvent(requestId, 'invalid_payload');
  });

  it('makes one file for a request delivered twice', async () => {
    const requestId = await requested(adminA);
    await runJob(tenantA, requestId, adminA);
    const first = await requestOf(tenantA, requestId);
    const files = (await filesIn(tenantA)).length;

    await runJob(tenantA, requestId, adminA);

    expect(await requestOf(tenantA, requestId)).toEqual(first);
    expect(await filesIn(tenantA)).toHaveLength(files);
  });

  it('does not find another tenant’s request, and changes nothing of it', async () => {
    const requestId = await requested(adminB);

    await expect(runJob(tenantA, requestId, adminA)).rejects.toMatchObject({
      code: 'not_found',
    });

    expect(await requestOf(tenantB, requestId)).toMatchObject({
      status: 'queued',
      output_file_id: null,
    });
  });

  it('does not find a request of another kind', async () => {
    const requestId = await asMigratorIn(tenantA.id, (client) =>
      insertRow(client, 'app.job_request', {
        tenant_id: tenantA.id,
        kind: 'erasure',
        requested_by: adminA.membershipId,
        permission: 'platform.erasure.request',
        filters: JSON.stringify({}),
        field_ids: ['app.audit_event.action'],
        output_sensitivity: 'internal',
        request_id: randomUUID(),
      }),
    );

    await expect(runJob(tenantA, requestId, adminA)).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});
