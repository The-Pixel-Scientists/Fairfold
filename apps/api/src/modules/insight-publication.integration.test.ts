// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Preparing a publication through the whole API against the test database:
// the route as a console member (session, permission, module switch,
// row-level security, replay, audit) and the preparation job as app_worker.
// Another tenant never sees the run, and the job holds a run's id and nothing
// else. The job runs end to end with the real output store over a fake scanner
// and an in-memory object store: it stores one clean file in its own tenant,
// holding public columns only and never an unreleased decision, and leaves the
// run `prepared` for a named member to submit.

import { randomUUID } from 'node:crypto';

import {
  defineHandler,
  startJobSender,
  stopJobSender,
  type JobSender,
} from '@pixel-scientists/db/jobs';
import { threeSixtyGivingFileSchema } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { runJob } from '../../../../packages/db/src/jobs/handler.ts';
import { databaseSettings, withClient } from '../../../../packages/db/test/connect.ts';
import {
  addReleased,
  addSubmission,
  decisionRow,
  publisherRow,
} from '../../../../packages/db/test/grants/decision-fixtures.ts';
import { jobRows } from '../../../../packages/db/test/jobs/helpers.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { expectLooksMissing, smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules, moduleDependencies } from '../modules.ts';
import type { Verdict } from '../platform/files/clamd.ts';
import { jobOutputs } from '../platform/files/job-output.ts';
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
const everything = { periodStart: '2000-01-01', periodEnd: '2100-12-31' };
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
const storedFor = (tenant: Tenant) =>
  [...objects].filter(([key]) => key.startsWith(`clean/${tenant.id}/`));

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

async function prepare(member: Member, key = randomUUID(), body: object = input): Promise<Run> {
  const response = await send(member, 'POST', '/console/publication-runs', body, key);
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

/** Runs the queued job as the worker would, in the tenant, through the wrapper that checks its payload. */
async function work(tenant: Tenant, data: Record<string, unknown>, causingUserId: string | null) {
  const found = insightComposition(
    moduleDependencies({ jobs: workerSender, jobOutputs: outputs }),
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

describe('the preparation job', () => {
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
    expect(storedFor(funder.tenant)).toEqual([]);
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

  it('ends the run failed when the funder has saved no 360Giving details, and stores nothing', async () => {
    const funder = await addFunder();
    const run = await prepare(funder.analyst, randomUUID(), {
      kind: 'three_sixty_giving',
      ...everything,
    });

    await work(funder.tenant, { runId: run.id }, funder.analyst.membershipId);

    expect(await runRow(funder.tenant, run.id)).toEqual([
      { state: 'failed', error_code: 'no_publisher', output_file_id: null },
    ]);
    expect(await rowsOf(funder.tenant, 'SELECT id FROM app.file')).toEqual([]);
    expect(storedFor(funder.tenant)).toEqual([]);
  });
});

interface Awards {
  readonly funder: Funder;
  readonly released: readonly string[];
  readonly unreleased: string;
  /** Ids that belong to the funder's own records and are not published. */
  readonly internal: readonly string[];
}

/** A funder with two released awards, one accepted decision that is not released, and publisher details. */
async function addAwards(): Promise<Awards> {
  const funder = await addFunder();
  const { tenant } = funder;
  return asMigratorIn(tenant.id, async (client) => {
    await insertRow(client, 'grants.publisher_setting', publisherRow(tenant));
    const first = await addReleased(client, tenant);
    const second = await addReleased(client, tenant);
    const waiting = await addSubmission(client, tenant);
    await insertRow(client, 'grants.decision', decisionRow(tenant, waiting));
    return {
      funder,
      released: [first.application, second.application],
      unreleased: waiting.application,
      internal: [
        tenant.id,
        first.parts.person,
        first.decision,
        first.manager,
        waiting.parts.person,
      ],
    };
  });
}

describe('the stored publication', () => {
  /** The run's file as the job stored it: its row, and its bytes from the object store. */
  async function storedFile(tenant: Tenant, runId: string) {
    const [run] = await runRow(tenant, runId);
    const files = await rowsOf<{
      id: string;
      job_output: boolean;
      scan_state: string;
      content_type: string;
      size_bytes: string;
      created_by: string;
      tenant_id: string;
    }>(
      tenant,
      `SELECT id, job_output, scan_state, content_type, size_bytes::text, created_by, tenant_id
         FROM app.file`,
    );
    const [object] = storedFor(tenant);
    return { run, files, object };
  }

  async function prepared(awards: Awards, body: object) {
    const { funder } = awards;
    const run = await prepare(funder.analyst, randomUUID(), body);
    const result = await work(funder.tenant, { runId: run.id }, funder.analyst.membershipId);
    expect(result.status).toBe('completed');
    return run;
  }

  it('stores one clean file in the tenant for the 360Giving build, with the released awards only', async () => {
    const awards = await addAwards();
    const { funder } = awards;
    const run = await prepared(awards, { kind: 'three_sixty_giving', ...everything });

    const { run: row, files, object } = await storedFile(funder.tenant, run.id);
    expect(files).toHaveLength(1);
    const [file] = files;
    expect(row).toEqual({ state: 'prepared', error_code: null, output_file_id: file?.id });
    expect(file).toMatchObject({
      job_output: true,
      scan_state: 'clean',
      content_type: 'application/json',
      created_by: funder.analyst.membershipId,
      tenant_id: funder.tenant.id,
    });
    expect(object?.[0]).toBe(`clean/${funder.tenant.id}/${file?.id}`);
    expect(Number(file?.size_bytes)).toBe(object?.[1].length);

    const text = Buffer.from(object?.[1] ?? []).toString('utf8');
    const published = threeSixtyGivingFileSchema.parse(JSON.parse(text));
    expect(published.grants).toHaveLength(2);
    for (const application of awards.released) expect(text).toContain(application);
    expect(text).not.toContain(awards.unreleased);
    for (const held of awards.internal) expect(text).not.toContain(held);
  });

  it('stores a plain-text note for the committed figures, naming no one and counting released awards only', async () => {
    const awards = await addAwards();
    const { funder } = awards;
    const run = await prepared(awards, { kind: 'sorp_grant_note', ...everything });

    const { run: row, files, object } = await storedFile(funder.tenant, run.id);
    expect(files).toHaveLength(1);
    expect(row).toMatchObject({ state: 'prepared', output_file_id: files[0]?.id });
    expect(files[0]?.content_type).toBe('text/plain');
    const text = Buffer.from(object?.[1] ?? []).toString('utf8');
    expect(text).toContain('Grants committed in GBP: 2 grants, £30,000');
    for (const held of [...awards.internal, awards.unreleased]) expect(text).not.toContain(held);
  });

  it('leaves the run prepared and not submitted, for a named member to submit', async () => {
    const awards = await addAwards();
    const run = await prepared(awards, { kind: 'annual_return', ...everything });

    expect(
      await rowsOf(
        awards.funder.tenant,
        'SELECT state, submitted_by, submitted_at FROM insight.publication_run WHERE id = $1',
        [run.id],
      ),
    ).toEqual([{ state: 'prepared', submitted_by: null, submitted_at: null }]);
  });

  it("does not let another tenant's job store or read the run's file", async () => {
    const awards = await addAwards();
    const run = await prepared(awards, { kind: 'three_sixty_giving', ...everything });
    const files = await rowsOf<{ id: string }>(awards.funder.tenant, 'SELECT id FROM app.file');
    expect(files).toHaveLength(1);

    // The same job, in tenant b, finds no such run and stores nothing in either tenant.
    const before = storedFor(awards.funder.tenant).length;
    const result = await work(b.tenant, { runId: run.id }, b.analyst.membershipId);
    expect(result.status).not.toBe('completed');
    expect(storedFor(awards.funder.tenant)).toHaveLength(before);
    expect(storedFor(b.tenant)).toEqual([]);
    expect(await rowsOf(b.tenant, 'SELECT id FROM app.file')).toEqual([]);

    // Tenant b's worker cannot read the file row.
    expect(
      await asRoleIn('app_worker', b.tenant.id, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          'SELECT id FROM app.file WHERE id = $1',
          [files[0]?.id],
        );
        return rows;
      }),
    ).toEqual([]);
  });
});
