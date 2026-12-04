// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Preparing a publication through the whole API against the test database:
// the route as a console member (session, permission, module switch,
// row-level security, replay, audit) and the preparation job as app_worker.
// Another tenant never sees the run, and the job holds a run's id and nothing
// else. The worker's reads of grants are the database's to grant (see the
// insight composition), so the job's end to end run waits for them.

import { randomUUID } from 'node:crypto';

import {
  defineHandler,
  startJobSender,
  stopJobSender,
  type JobSender,
} from '@pixel-scientists/db/jobs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { runJob } from '../../../../packages/db/src/jobs/handler.ts';
import { databaseSettings, withClient } from '../../../../packages/db/test/connect.ts';
import { jobRows } from '../../../../packages/db/test/jobs/helpers.ts';
import { asMigratorIn, createTestTenant } from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { expectLooksMissing, smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules, moduleDependencies } from '../modules.ts';
import { insightComposition } from './insight.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const QUEUE = 'insight.publication_prepare';

const { database: settings } = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41134',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(settings, logger);
const jobs = await database.startJobs(() => undefined);
const auth = testAuth();
const api = await buildApp({
  logger,
  checkDatabase: () => database.check(),
  inTenant: database.inTenant,
  auth: auth.module,
  ...composeModules({ publicTenants: database.publicTenants, jobs }),
});

const { host, port, database: name, password } = databaseSettings('app_worker', 4);
const worker = createDatabase<unknown>({
  host,
  port,
  database: name,
  password,
  role: 'app_worker',
  maxConnections: 4,
  applicationName: 'tps-api-tests',
});
let workerSender: JobSender;

type Tenant = Awaited<ReturnType<typeof createTestTenant>>;

interface Funder {
  readonly tenant: Tenant;
  readonly analyst: Member;
  readonly reviewer: Member;
}

const input = { kind: 'sorp_grant_note', periodStart: '2026-04-01', periodEnd: '2027-03-31' };
const stored: string[] = [];

async function addFunder(modules = ['grants', 'insight']): Promise<Funder> {
  const tenant = await createTestTenant();
  const analyst = await addMember(tenant, 'console', 'analyst');
  const reviewer = await addMember(tenant, 'console', 'reviewer');
  for (const module of modules) await switchModule(tenant, module);
  return { tenant, analyst, reviewer };
}

let a: Funder;
let b: Funder;
let off: Funder;

beforeAll(async () => {
  workerSender = await startJobSender(worker, () => undefined);
  [a, b, off] = await Promise.all([addFunder(), addFunder(), addFunder(['grants'])]);
}, 120_000);

afterAll(async () => {
  await withClient('migrator', async (client) => {
    await client.query('DELETE FROM pgboss.job WHERE name = $1', [QUEUE]);
  });
  await stopJobSender(workerSender);
  await api.close();
  await database.close();
  await worker.destroy();
});

/** A request as `member`, with an idempotency key on a POST and a recent sign-in. */
const send = (
  member: Member,
  method: 'GET' | 'POST',
  url: string,
  payload?: unknown,
  key = randomUUID(),
) =>
  api.inject({
    method,
    url: `/api${url}`,
    headers: {
      ...(method === 'POST' ? { 'idempotency-key': key } : {}),
      ...auth.as({
        app: member.app,
        session: testSession({
          app: member.app,
          userId: member.userId,
          tenant: member.tenant.id,
          recentAuthAt: new Date(),
        }),
      }),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

interface Run {
  id: string;
  state: string;
  errorCode: string | null;
  outputFileId: string | null;
}

async function prepare(member: Member, key = randomUUID()): Promise<Run> {
  const response = await send(member, 'POST', '/console/publication-runs', input, key);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Run>();
}

const runRow = (tenant: Tenant, id: string) =>
  rowsOf<{ state: string; error_code: string | null; output_file_id: string | null }>(
    tenant,
    'SELECT state, error_code, output_file_id FROM insight.publication_run WHERE id = $1',
    [id],
  );

const queuedFor = (runId: string) => jobRows("name = $1 AND data ->> 'runId' = $2", [QUEUE, runId]);

describe('who may prepare a publication', () => {
  it('refuses a member without the permission, and answers 404 for a tenant with insight off', async () => {
    expect((await send(a.reviewer, 'POST', '/console/publication-runs', input)).statusCode).toBe(
      403,
    );
    expect((await send(off.analyst, 'POST', '/console/publication-runs', input)).statusCode).toBe(
      404,
    );
    expect(await rowsOf(a.tenant, 'SELECT id FROM insight.publication_run')).toEqual([]);
  });

  it('refuses a request with no session', async () => {
    const response = await api.inject({
      method: 'POST',
      url: '/api/console/publication-runs',
      headers: { 'idempotency-key': randomUUID() },
      payload: input,
    });
    expect(response.statusCode).toBe(401);
  });

  it('refuses a period that ends before it starts, and a kind that does not exist', async () => {
    const backwards = { ...input, periodStart: '2027-04-01' };
    expect((await send(a.analyst, 'POST', '/console/publication-runs', backwards)).statusCode).toBe(
      400,
    );
    const unknown = { ...input, kind: 'tax_return' };
    expect((await send(a.analyst, 'POST', '/console/publication-runs', unknown)).statusCode).toBe(
      400,
    );
  });
});

describe('preparing a run', () => {
  it('inserts a preparing run, queues one job holding its id, and audits it', async () => {
    const run = await prepare(a.analyst);
    expect(run).toMatchObject({ state: 'preparing', outputFileId: null, errorCode: null });

    const queued = await queuedFor(run.id);
    expect(queued).toHaveLength(1);
    expect(Object.keys(queued[0]?.data ?? {}).sort()).toEqual([
      'causingUserId',
      'requestId',
      'runId',
      'tenantId',
    ]);
    expect(queued[0]?.data['tenantId']).toBe(a.tenant.id);
    expect(queued[0]?.data['causingUserId']).toBe(a.analyst.membershipId);

    const prepared = (await events(a.tenant, 'insight.publication_run.prepared')).filter(
      (event) => event.entity_id === run.id,
    );
    expect(prepared).toHaveLength(1);
    expect(prepared[0]?.actor_id).toBe(a.analyst.membershipId);
  });

  it('answers a repeat of the same request with the same run and one job', async () => {
    const key = randomUUID();
    const first = await prepare(a.analyst, key);
    const second = await send(a.analyst, 'POST', '/console/publication-runs', input, key);
    expect(second.statusCode).toBe(201);
    expect(second.json<Run>().id).toBe(first.id);
    expect(await queuedFor(first.id)).toHaveLength(1);
  });

  it('says so, and creates nothing, when the tenant has grants off', async () => {
    const funder = await addFunder(['insight']);
    const response = await send(funder.analyst, 'POST', '/console/publication-runs', input);
    expect(response.statusCode).toBe(409);
    expect(await rowsOf(funder.tenant, 'SELECT id FROM insight.publication_run')).toEqual([]);
  });

  it("keeps a run from another tenant's members", async () => {
    const run = await prepare(a.analyst);
    expectLooksMissing(
      await send(b.analyst, 'GET', `/console/publication-runs/${run.id}`),
      await send(b.analyst, 'GET', `/console/publication-runs/${randomUUID()}`),
    );
    const listed = await send(b.analyst, 'GET', '/console/publication-runs');
    expect(listed.json<{ runs: Run[] }>().runs.map(({ id }) => id)).not.toContain(run.id);
  });
});

describe('the preparation job', () => {
  /** Runs the queued job as the worker would, in the tenant, through the wrapper that checks its payload. */
  async function work(tenant: Tenant, data: Record<string, unknown>, causingUserId: string | null) {
    const found = insightComposition(
      moduleDependencies({
        jobs: workerSender,
        jobOutputs: {
          store: () => {
            stored.push('stored');
            return Promise.reject(new Error('Nothing should be stored.'));
          },
        },
      }),
    ).jobs?.find((job) => job.queue.name === QUEUE);
    if (found === undefined) throw new Error('No publication job.');
    return runJob(
      { db: worker, sender: workerSender, logger: { error: () => undefined } },
      defineHandler<unknown, z.ZodObject, 'tenant'>(found.queue, found.handler),
      {
        id: randomUUID(),
        data: { ...data, tenantId: tenant.id, requestId: randomUUID(), causingUserId },
      },
    );
  }

  it('ends the run failed with a code and stores nothing, when grants was switched off', async () => {
    const funder = await addFunder();
    const run = await prepare(funder.analyst);
    await switchModule(funder.tenant, 'grants', false);

    const result = await work(funder.tenant, { runId: run.id }, funder.analyst.membershipId);

    expect(result.status).toBe('completed');
    expect(await runRow(funder.tenant, run.id)).toEqual([
      { state: 'failed', error_code: 'grants_off', output_file_id: null },
    ]);
    expect(await rowsOf(funder.tenant, 'SELECT id FROM app.file')).toEqual([]);
    expect(stored).toEqual([]);
    const audited = (await events(funder.tenant, 'insight.publication_run.prepared')).filter(
      (event) => event.entity_id === run.id,
    );
    expect(audited.length).toBeGreaterThan(1);
  });

  it('ends the run failed when the member who asked can no longer prepare publications', async () => {
    const funder = await addFunder();
    const run = await prepare(funder.analyst);
    await asMigratorIn(funder.tenant.id, (client) =>
      client.query("UPDATE app.membership SET roles = ARRAY['reviewer'] WHERE id = $1", [
        funder.analyst.membershipId,
      ]),
    );

    await work(funder.tenant, { runId: run.id }, funder.analyst.membershipId);

    expect(await runRow(funder.tenant, run.id)).toEqual([
      { state: 'failed', error_code: 'not_allowed', output_file_id: null },
    ]);
  });

  it("does not take another tenant's run, and refuses a payload with more than an id", async () => {
    const run = await prepare(a.analyst);

    const wrongTenant = await work(b.tenant, { runId: run.id }, b.analyst.membershipId);
    expect(wrongTenant.status).not.toBe('completed');
    expect(await runRow(a.tenant, run.id)).toEqual([
      { state: 'preparing', error_code: null, output_file_id: null },
    ]);

    const extra = await work(a.tenant, { runId: run.id, kind: 'three_sixty_giving' }, null);
    expect(extra.status).not.toBe('completed');
  });

  it.todo(
    'prepares a run end to end as app_worker, once the database lets the worker read grants for the file and the figures',
  );
});
