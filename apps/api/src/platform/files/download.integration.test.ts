// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Asking for a subject access export, reading its status and downloading its
// file through the whole API, against the test database as app_api and the
// development SeaweedFS and clamd (see files.integration.test.ts). The job is
// played by app_worker keeping a clean output and the migrator moving the
// request to ready, as the subject access job does. Only the member who asked
// reads the request and downloads the file, while it is ready and unexpired
// and they still hold the permission; everyone else gets the same 404.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant, type Kysely } from '@pixel-scientists/db';
import type { JobSender } from '@pixel-scientists/db/jobs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import { connectionSettings } from '../../../../../packages/db/test/connect.ts';
import { addPerson } from '../../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { addMember, events, type Member } from '../../../test/settings-api.ts';
import {
  captureLogs,
  expectLooksMissing,
  smtpTestSettings,
  testAuth,
  testSession,
} from '../../../test/support.ts';
import { buildApp } from '../../app.ts';
import { loadConfig } from '../../config.ts';
import { openDatabase, type ApiDatabase } from '../../database.ts';
import { createLogger } from '../../logger.ts';
import { composeModules } from '../../modules.ts';
import { createFileService, createJobOutputs, loadFileSettings } from './index.ts';

vi.setConfig({ testTimeout: 60_000 });

const settings = loadFileSettings(process.env);
const auth = testAuth();
const logs = captureLogs();

let api: FastifyInstance;
let database: ApiDatabase;
let worker: Kysely<unknown>;
let jobs: JobSender;
let tenantA: TestTenant;
let tenantB: TestTenant;
let adminA: Member;
let otherAdminA: Member;
let managerA: Member;
let adminB: Member;
let person: string;

beforeAll(async () => {
  const { database: databaseSettings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41006',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'info', destination: logs.stream });
  database = openDatabase(databaseSettings, logger);
  jobs = await database.startJobs(() => undefined);
  const creds = connectionSettings('app_worker');
  worker = createDatabase<unknown>({
    host: creds.host,
    port: creds.port,
    database: creds.database,
    role: 'app_worker',
    password: creds.password,
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });

  [tenantA, tenantB] = await Promise.all([createTestTenant(), createTestTenant()]);
  adminA = await addMember(tenantA, 'console', 'tenant_admin');
  otherAdminA = await addMember(tenantA, 'console', 'tenant_admin');
  managerA = await addMember(tenantA, 'console', 'programme_manager');
  adminB = await addMember(tenantB, 'console', 'tenant_admin');
  person = await asMigratorIn(tenantA.id, (client) => addPerson(client, tenantA));

  const composed = composeModules({ publicTenants: database.publicTenants, jobs });
  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    files: createFileService(settings),
    auth: auth.module,
    ...composed,
  });
}, 60_000);

afterAll(async () => {
  await api.close();
  await worker.destroy();
  await database.close();
});

const headers = (member: Member) =>
  auth.as({
    app: 'console',
    session: testSession({
      app: 'console',
      userId: member.userId,
      tenant: member.tenant.id,
      recentAuthAt: new Date(),
    }),
  });

const ask = (member: Member, partyId: string, key: string = randomUUID()) =>
  api.inject({
    method: 'POST',
    url: '/api/console/subject-access-requests',
    headers: { ...headers(member), 'idempotency-key': key },
    payload: { partyId },
  });

const status = (member: Member, requestId: string) =>
  api.inject({
    method: 'GET',
    url: `/api/console/subject-access-requests/${requestId}`,
    headers: headers(member),
  });

const download = (member: Member, fileId: string) =>
  api.inject({ method: 'GET', url: `/api/console/files/${fileId}`, headers: headers(member) });

const bytes = Buffer.from('{"version":1}');

/** What the job does: keep a clean output as app_worker, then mark the request ready with it. */
async function finish(tenant: TestTenant, requestId: string, createdBy: string): Promise<string> {
  const outputs = createJobOutputs(settings);
  const fileId = await withTenant(worker, trustedTenantId(tenant.id), (tx) =>
    outputs.store(tx, {
      name: 'subject-access-export.json',
      contentType: 'application/json',
      bytes,
      createdBy,
    }),
  );
  await asMigratorIn(tenant.id, async (client) => {
    await client.query(`UPDATE app.job_request SET status = 'running' WHERE id = $1`, [requestId]);
    await client.query(
      `UPDATE app.job_request SET status = 'ready', output_file_id = $2 WHERE id = $1`,
      [requestId, fileId],
    );
  });
  return fileId;
}

async function readyRequest(
  member: Member = adminA,
): Promise<{ requestId: string; fileId: string }> {
  const asked = await ask(member, person);
  expect(asked.statusCode, asked.body).toBe(202);
  const { requestId } = asked.json<{ requestId: string }>();
  const fileId = await finish(member.tenant, requestId, member.membershipId);
  return { requestId, fileId };
}

describe('POST /console/subject-access-requests', () => {
  it('records the request under the permission with the person as its filter, and its event', async () => {
    const asked = await ask(adminA, person);
    expect(asked.statusCode, asked.body).toBe(202);
    const { requestId } = asked.json<{ requestId: string }>();

    const rows = await asMigratorIn(tenantA.id, async (client) => {
      const { rows } = await client.query<Record<string, unknown>>(
        `SELECT kind, status, permission, filters, requested_by FROM app.job_request WHERE id = $1`,
        [requestId],
      );
      return rows;
    });
    expect(rows).toEqual([
      {
        kind: 'subject_access',
        status: 'queued',
        permission: 'platform.subject_access.request',
        filters: { partyId: person },
        requested_by: adminA.membershipId,
      },
    ]);
    const requested = await events(tenantA, 'platform.subject_access.requested');
    expect(requested.map((event) => event.entity_id)).toContain(requestId);

    const read = await status(adminA, requestId);
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ id: requestId, status: 'queued' });
  });

  it('answers a retry with the same key with the request it made', async () => {
    const key = randomUUID();
    const first = await ask(adminA, person, key);
    const again = await ask(adminA, person, key);
    expect(first.statusCode).toBe(202);
    expect(again.json()).toEqual(first.json());
  });

  it('refuses a party the tenant does not hold with the same 404 as a missing one', async () => {
    const outside = await asMigratorIn(tenantB.id, (client) => addPerson(client, tenantB));
    expectLooksMissing(await ask(adminA, outside), await ask(adminA, randomUUID()));
  });

  it('refuses a member without the permission', async () => {
    expect((await ask(managerA, person)).statusCode).toBe(403);
  });

  it('lets only the member who asked read the request', async () => {
    const { requestId } = await readyRequest();
    expectLooksMissing(await status(otherAdminA, requestId), await status(adminA, randomUUID()));
    expect((await status(adminB, requestId)).statusCode).toBe(404);
  });
});

describe('GET /console/files/:fileId', () => {
  it('sends the file to the member who asked, as an attachment, and records the download', async () => {
    const { requestId, fileId } = await readyRequest();
    const read = await status(adminA, requestId);
    expect(read.json()).toMatchObject({ status: 'ready', fileId });

    const sent = await download(adminA, fileId);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.headers['content-type']).toMatch(/^application\/json/);
    expect(sent.headers['content-disposition']).toContain('subject-access-export.json');
    expect(sent.headers['cache-control']).toBe('private, no-store');
    expect(sent.rawPayload).toEqual(bytes);

    const downloaded = await events(tenantA, 'platform.file.downloaded');
    expect(downloaded.filter((event) => event.entity_id === fileId)).toHaveLength(1);
  });

  it('answers anyone else, another tenant and a file that is no output with the same 404', async () => {
    const { fileId } = await readyRequest();
    const missing = await download(adminA, randomUUID());
    expectLooksMissing(await download(otherAdminA, fileId), missing);
    expect((await download(adminB, fileId)).statusCode).toBe(404);
  });

  it('refuses a file once its request has expired', async () => {
    const { fileId } = await readyRequest();
    const later = Date.now() + 8 * 24 * 60 * 60 * 1000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      expect((await download(adminA, fileId)).statusCode).toBe(404);
    } finally {
      now.mockRestore();
    }
  });

  it('refuses a member who no longer holds the permission the request stood under', async () => {
    const member = await addMember(tenantA, 'console', 'tenant_admin');
    const { fileId } = await readyRequest(member);
    await asMigratorIn(tenantA.id, (client) =>
      client.query(`UPDATE app.membership SET roles = '{analyst}' WHERE id = $1`, [
        member.membershipId,
      ]),
    );
    expect((await download(member, fileId)).statusCode).toBe(404);
  });
});
