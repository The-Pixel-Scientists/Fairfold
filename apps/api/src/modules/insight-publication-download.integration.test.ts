// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Downloading the file a publication run prepared (#319), through the whole
// API with the real file service, against the test database as app_api and
// the development SeaweedFS and clamd (see files.integration.test.ts). The job
// is played by app_worker keeping a clean output and marking the run
// prepared with it, as the preparation job does. Any member who manages
// publications can read the file to check it, each read is recorded, and a
// run with no file yet, another tenant's run or a run that does not exist all
// get the same 404.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant, type Kysely } from '@pixel-scientists/db';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { connectionSettings } from '../../../../packages/db/test/connect.ts';
import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { expectLooksMissing, smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase, type ApiDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { createFileService, createJobOutputs, loadFileSettings } from '../platform/files/index.ts';

vi.setConfig({ testTimeout: 60_000 });

const settings = loadFileSettings(process.env);
const auth = testAuth();

let api: FastifyInstance;
let database: ApiDatabase;
let worker: Kysely<unknown>;
let tenantA: TestTenant;
let tenantB: TestTenant;
let analystA: Member;
let colleagueA: Member;
let reviewerA: Member;
let analystB: Member;

beforeAll(async () => {
  const { database: databaseSettings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41497',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(databaseSettings, logger);
  const jobs = await database.startJobs(() => undefined);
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
  for (const tenant of [tenantA, tenantB]) {
    await switchModule(tenant, 'grants');
    await switchModule(tenant, 'insight');
  }
  analystA = await addMember(tenantA, 'console', 'analyst');
  colleagueA = await addMember(tenantA, 'console', 'analyst');
  reviewerA = await addMember(tenantA, 'console', 'reviewer');
  analystB = await addMember(tenantB, 'console', 'analyst');

  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    files: createFileService(settings),
    auth: auth.module,
    ...composeModules({ publicTenants: database.publicTenants, jobs }),
  });
}, 60_000);

afterAll(async () => {
  // Migration 0021's down refuses while a membership holds a wave 1 role.
  await asMigratorIn(tenantA.id, (client) =>
    client.query(`UPDATE app.membership SET roles = '{reviewer}' WHERE id = ANY($1)`, [
      [analystA.membershipId, colleagueA.membershipId],
    ]),
  );
  await asMigratorIn(tenantB.id, (client) =>
    client.query(`UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1`, [
      analystB.membershipId,
    ]),
  );
  await api.close();
  await worker.destroy();
  await database.close();
});

const download = (member: Member, runId: string) =>
  api.inject({
    method: 'GET',
    url: `/api/console/publication-runs/${runId}/download`,
    headers: auth.as({
      app: 'console',
      session: testSession({
        app: 'console',
        userId: member.userId,
        tenant: member.tenant.id,
        recentAuthAt: new Date(),
      }),
    }),
  });

/** A run the analyst asked for, still preparing. */
async function aRun(tenant: TestTenant, preparedBy: Member): Promise<string> {
  return asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO insight.publication_run (tenant_id, kind, period_start, period_end, prepared_by)
       VALUES ($1, 'three_sixty_giving', '2025-04-01', '2026-03-31', $2) RETURNING id`,
      [tenant.id, preparedBy.membershipId],
    );
    const [row] = rows;
    if (row === undefined) throw new Error('No run was inserted.');
    return row.id;
  });
}

type RunTable = {
  'insight.publication_run': { id: string; state: string; output_file_id: string | null };
};

/** What the preparation job does: keep a clean output as app_worker and mark the run prepared. */
async function prepared(tenant: TestTenant, preparedBy: Member, bytes: Buffer) {
  const runId = await aRun(tenant, preparedBy);
  const outputs = createJobOutputs(settings);
  const fileId = await withTenant(worker, trustedTenantId(tenant.id), async (tx) => {
    const id = await outputs.store(tx, {
      name: '360giving-2025-04-01-to-2026-03-31.json',
      contentType: 'application/json',
      bytes,
      createdBy: preparedBy.membershipId,
    });
    await tx
      .$extendTables<RunTable>()
      .updateTable('insight.publication_run')
      .set({ state: 'prepared', output_file_id: id })
      .where('id', '=', runId)
      .execute();
    return id;
  });
  return { runId, fileId };
}

const grants = () => Buffer.from(JSON.stringify({ grants: [{ id: randomUUID() }] }));

describe("a publication run's file", () => {
  it('is sent to the member who prepared it and to a colleague who checks it, and each read is recorded', async () => {
    const bytes = grants();
    const { runId, fileId } = await prepared(tenantA, analystA, bytes);

    for (const member of [analystA, colleagueA]) {
      const response = await download(member, runId);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.headers['content-disposition']).toContain('attachment');
      expect(response.rawPayload.equals(bytes)).toBe(true);
    }
    const reads = (await events(tenantA, 'platform.file.downloaded')).filter(
      (event) => event.entity_id === fileId,
    );
    expect(reads).toHaveLength(2);
  });

  it('is still sent once the run is marked submitted', async () => {
    const bytes = grants();
    const { runId } = await prepared(tenantA, analystA, bytes);
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `UPDATE insight.publication_run SET state = 'submitted', submitted_by = $2 WHERE id = $1`,
        [runId, colleagueA.membershipId],
      ),
    );
    const response = await download(colleagueA, runId);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.rawPayload.equals(bytes)).toBe(true);
  });

  it('is missing while the run is still preparing, as a run that does not exist is', async () => {
    const runId = await aRun(tenantA, analystA);
    expectLooksMissing(await download(analystA, runId), await download(analystA, randomUUID()));
  });

  it("is missing to another tenant's analyst, and refused to a member who does not manage publications", async () => {
    const { runId } = await prepared(tenantA, analystA, grants());
    expectLooksMissing(await download(analystB, runId), await download(analystB, randomUUID()));
    expect((await download(reviewerA, runId)).statusCode).toBe(403);
  });
});
