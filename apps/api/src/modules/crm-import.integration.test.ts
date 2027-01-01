// SPDX-License-Identifier: AGPL-3.0-or-later
//
// crm's CSV import and its timeline through the whole API against the test
// database: the import routes as app_api (sessions, the policy, the module
// switch, step-up, replays and the audit log), the parse job and the timeline
// event handler as app_worker, for two tenants. The files are in-memory
// objects behind the file service's clean-only read, and every name and email
// is invented. The handlers' own rules are tested with crm.

import { createHash, randomUUID } from 'node:crypto';

import {
  defineHandler,
  startJobSender,
  stopJobSender,
  type JobSender,
} from '@pixel-scientists/db/jobs';
import { parseEvent } from '@pixel-scientists/domain/events';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { runJob } from '../../../../packages/db/src/jobs/handler.ts';
import { databaseSettings, withClient } from '../../../../packages/db/test/connect.ts';
import {
  addReleased,
  addSubmission,
  decisionRow,
  type Submission,
} from '../../../../packages/db/test/grants/decision-fixtures.ts';
import { jobRows } from '../../../../packages/db/test/jobs/helpers.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  committedIn,
  createTestTenant,
  insertRow,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { addMember, type Member } from '../../test/settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig, Secret } from '../config.ts';
import { openDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { jobFiles } from '../platform/files/index.ts';
import { workerModuleJobs } from '../worker/module-jobs.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const settings = {
  crm: { previewSecret: new Secret('a-test-secret-that-is-at-least-32-bytes') },
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};
const { database: databaseSettingsOf } = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41133',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(databaseSettingsOf, logger);
const jobs = await database.startJobs(() => undefined);
const auth = testAuth();
const api = await buildApp({
  logger,
  checkDatabase: () => database.check(),
  inTenant: database.inTenant,
  auth: auth.module,
  ...composeModules({ publicTenants: database.publicTenants, jobs, settings }),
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

let a: Tenant;
let b: Tenant;
let off: Tenant;
let managerA: Member;
let reviewerA: Member;
let managerB: Member;
let managerOff: Member;

beforeAll(async () => {
  [a, b, off] = await Promise.all([createTestTenant(), createTestTenant(), createTestTenant()]);
  managerA = await addMember(a, 'console', 'programme_manager');
  reviewerA = await addMember(a, 'console', 'reviewer');
  managerB = await addMember(b, 'console', 'programme_manager');
  managerOff = await addMember(off, 'console', 'programme_manager');
  await Promise.all([a, b].map((tenant) => switchModule(tenant, 'crm')));
  await Promise.all([a, b].map((tenant) => switchModule(tenant, 'grants')));
  workerSender = await startJobSender(worker, () => undefined);
}, 120_000);

afterAll(async () => {
  // A queued parse job left behind would stop migration 0063's rollback test.
  await withClient('migrator', (client) =>
    client.query('DELETE FROM pgboss.job WHERE name = ANY($1) AND data ->> $2 = ANY($3)', [
      ['crm.import_parse', 'events.crm'],
      'tenantId',
      [a.id, b.id, off.id],
    ]),
  );
  await stopJobSender(workerSender);
  await api.close();
  await database.close();
  await worker.destroy();
});

const csv = (rows: readonly string[]) =>
  ['given_name,family_name,email,phone\r\n', ...rows.map((row) => `${row}\r\n`)].join('');

const objects = new Map<string, Buffer>();

/** A file of `tenant` in `state`, with its bytes in the object store when it has any. */
async function file(
  tenant: Tenant,
  member: Member,
  text: string,
  state: 'pending' | 'clean' | 'infected' = 'clean',
  contentType = 'text/csv',
): Promise<string> {
  const bytes = Buffer.from(text);
  const id = await asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO app.file (tenant_id, name, content_type, size_bytes, created_by)
       VALUES (app.current_tenant_id(), 'People.csv', $3, $1, $2) RETURNING id`,
      [bytes.length, member.membershipId, contentType],
    );
    const created = rows[0]?.id ?? '';
    if (state === 'infected') {
      await client.query(`UPDATE app.file SET scan_state = 'infected' WHERE id = $1`, [created]);
    } else if (state === 'clean') {
      await client.query(
        `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3, scan_version = 100
          WHERE id = $1`,
        [created, createHash('sha256').update(bytes).digest(), `clean/${tenant.id}/${created}`],
      );
    }
    return created;
  });
  objects.set(`clean/${tenant.id}/${id}`, bytes);
  return id;
}

/** A clean plain text file stored by the worker, as a job's output such as an export is. */
async function jobOutput(tenant: Tenant, member: Member, text: string): Promise<string> {
  const bytes = Buffer.from(text);
  const id = await withClient('app_worker', (client) =>
    committedIn(client, tenant.id, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO app.file (tenant_id, name, content_type, size_bytes, created_by)
         VALUES (app.current_tenant_id(), 'audit-log.csv', 'text/plain', $1, $2) RETURNING id`,
        [bytes.length, member.membershipId],
      );
      const created = rows[0]?.id ?? '';
      await tx.query(
        `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3, scan_version = 100
          WHERE id = $1`,
        [created, createHash('sha256').update(bytes).digest(), `clean/${tenant.id}/${created}`],
      );
      return created;
    }),
  );
  objects.set(`clean/${tenant.id}/${id}`, bytes);
  return id;
}

const reader = jobFiles({
  storage: {
    get: (key) => {
      const found = objects.get(key);
      return Promise.resolve(found === undefined ? null : new Response(found).body);
    },
  },
  scan: () => Promise.resolve('clean'),
  version: () => Promise.resolve(100),
});

type Method = 'GET' | 'POST';

/** A request as `member`, with an idempotency key on a POST and a recent sign-in when asked. */
const send = (
  member: Member,
  method: Method,
  url: string,
  payload?: unknown,
  { key = randomUUID(), recent = true } = {},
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
          recentAuthAt: recent ? new Date() : null,
        }),
      }),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

async function answer<T>(response: ReturnType<typeof send>, status = 200): Promise<T> {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  return answered.json<T>();
}

const withoutRequestId = (body: string) => body.replaceAll(/"requestId":"[^"]*"/g, '');

interface ImportJob {
  id: string;
  state: string;
  failure: string | null;
  rows: { total: number; valid: number; withErrors: number; duplicates: number };
}

const mapping = [
  { column: 1, field: 'given_name' },
  { column: 2, field: 'family_name' },
  { column: 3, field: 'email' },
  { column: 4, field: 'phone' },
];
const startBody = (fileId: string) => ({ fileId, target: 'person', headerRow: true, mapping });

const start = (member: Member, fileId: string, options?: Parameters<typeof send>[4]) =>
  send(member, 'POST', '/console/crm/imports', startBody(fileId), options);

/** Runs the named crm queue's job as the worker would, in the tenant, through the wrapper that checks its payload. */
async function work(queue: string, tenant: Tenant, data: Record<string, unknown>) {
  const found = workerModuleJobs(
    {
      sender: { send: () => Promise.resolve({ sent: true }) },
      portalOrigin: 'https://portal.example.org',
    },
    { jobs: workerSender, jobFiles: reader, settings },
  ).find((job) => job.queue.name === queue);
  if (found === undefined) throw new Error(`No job for ${queue}.`);
  return runJob(
    { db: worker, sender: workerSender, logger: { error: () => undefined } },
    defineHandler<unknown, z.ZodObject, 'tenant'>(found.queue, found.handler),
    {
      id: randomUUID(),
      data: { ...data, tenantId: tenant.id, requestId: randomUUID(), causingUserId: null },
    },
  );
}

const parse = (tenant: Tenant, importId: string) => work('crm.import_parse', tenant, { importId });

const count = async (tenant: Tenant, table: string) =>
  Number((await rowsOf<{ n: string }>(tenant, `SELECT count(*) AS n FROM ${table}`))[0]?.n);

const auditRows = (tenant: Tenant, action: string) =>
  rowsOf<{ entity_id: string; subject_party_id: string | null; changes: object }>(
    tenant,
    'SELECT entity_id, subject_party_id, changes FROM app.audit_event WHERE action = $1',
    [action],
  );

/** A result in which every row came to nothing. */
const nothing = {
  created: 0,
  changed: 0,
  linked: 0,
  same: 0,
  movedOn: 0,
  leftOut: 0,
  skippedDuplicates: 0,
  skippedErrors: 0,
};

describe('who may reach the import routes', () => {
  it('refuses a member without the permission, a stale sign-in and no session, and answers 404 with crm off', async () => {
    const fileId = await file(a, managerA, csv(['Ada,Quillfeather,ada.perm@example.test,']));
    expect((await start(reviewerA, fileId)).statusCode).toBe(403);
    expect((await start(managerA, fileId, { recent: false })).statusCode).toBe(403);
    expect(
      (await api.inject({ method: 'GET', url: `/api/console/crm/imports/${randomUUID()}` }))
        .statusCode,
    ).toBe(401);
    expect((await start(managerOff, fileId)).statusCode).toBe(404);
    expect(await count(a, 'crm.import_job')).toBe(0);
  });
});

describe('starting an import', () => {
  it('queues the parse job with the import id only, audits ids only, and answers a repeated key with the same import', async () => {
    const fileId = await file(a, managerA, csv(['Ada,Quillfeather,ada.queue@example.test,']));
    const key = randomUUID();
    const started = await answer<ImportJob>(start(managerA, fileId, { key }), 202);
    expect(started.state).toBe('queued');

    const [queued] = await jobRows(`name = 'crm.import_parse' AND data ->> 'importId' = $1`, [
      started.id,
    ]);
    expect(Object.keys(queued?.data ?? {}).sort()).toEqual([
      'causingUserId',
      'importId',
      'requestId',
      'tenantId',
    ]);
    const [event] = await auditRows(a, 'crm.import.started');
    expect(event?.entity_id).toBe(started.id);
    expect(JSON.stringify(event)).not.toContain('Quillfeather');

    const again = await answer<ImportJob>(start(managerA, fileId, { key }), 202);
    expect(again.id).toBe(started.id);
    expect(await count(a, 'crm.import_job')).toBe(1);
  });

  it('refuses a file that is not clean, is in use, or is another tenant’s, the same way, and queues nothing', async () => {
    const before = await count(a, 'crm.import_job');
    const pending = await file(a, managerA, csv([]), 'pending');
    const infected = await file(a, managerA, csv([]), 'infected');
    const theirs = await file(b, managerB, csv(['Bea,Thornwick,bea.theirs@example.test,']));
    const used = await file(a, managerA, csv(['Cleo,Marsh,cleo.used@example.test,']));
    await answer(start(managerA, used), 202);

    const refused = await Promise.all(
      [pending, infected, theirs, used].map((fileId) => start(managerA, fileId)),
    );
    expect(refused.map(({ statusCode }) => statusCode)).toEqual([409, 409, 409, 409]);
    expect(new Set(refused.map(({ body }) => withoutRequestId(body))).size).toBe(1);
    expect(await count(a, 'crm.import_job')).toBe(before + 1);
    expect(await count(b, 'crm.import_job')).toBe(0);
  });
});

describe('which files may start an import', () => {
  const queued = (tenant: Tenant) =>
    withClient('migrator', async (client) => {
      const { rows } = await client.query<{ n: string }>(
        'SELECT count(*) AS n FROM pgboss.job WHERE name = $1 AND data ->> $2 = $3',
        ['crm.import_parse', 'tenantId', tenant.id],
      );
      return Number(rows[0]?.n);
    });

  it("refuses a job's output, a PDF, a spreadsheet and another member's CSV, and queues nothing", async () => {
    const text = csv(['Ada,Quillfeather,ada.kind@example.test,']);
    const jobs = await queued(a);
    const imports = await count(a, 'crm.import_job');
    const started = (await auditRows(a, 'crm.import.started')).length;
    const files = [
      await jobOutput(a, managerA, text),
      await file(a, managerA, text, 'clean', 'application/pdf'),
      await file(a, managerA, text, 'clean', 'application/vnd.oasis.opendocument.spreadsheet'),
      await file(a, reviewerA, text),
    ];

    const refused = await Promise.all(files.map((fileId) => start(managerA, fileId)));
    expect(refused.map(({ statusCode }) => statusCode)).toEqual([409, 409, 409, 409]);
    expect(new Set(refused.map(({ body }) => withoutRequestId(body))).size).toBe(1);
    expect(refused[0]?.body).not.toContain('Quillfeather');
    expect(await count(a, 'crm.import_job')).toBe(imports);
    expect(await queued(a)).toBe(jobs);
    expect(await auditRows(a, 'crm.import.started')).toHaveLength(started);
  });

  it("takes the member's own CSV", async () => {
    const fileId = await file(a, managerA, csv(['Ada,Quillfeather,ada.own@example.test,']));
    await answer<ImportJob>(start(managerA, fileId), 202);
  });
});

describe('the parse job and the confirmation', () => {
  const rows = (tag: string) => [
    `Ada,Quillfeather,ada.${tag}@example.test,+44 7700 900982`,
    'Bob,Marsh,not-an-email,',
    `Cleo,Thornwick,cleo.${tag}@example.test,`,
    `Dan,Existing,dan.${tag}@example.test,`,
  ];

  it('checks a clean file, reports a bad row, and creates the valid rows and no others on confirmation', async () => {
    const tag = randomUUID().slice(0, 8);
    await asMigratorIn(a.id, (client) =>
      addPerson(client, a, { email: `dan.${tag}@example.test` }),
    );
    const started = await answer<ImportJob>(
      start(managerA, await file(a, managerA, csv(rows(tag)))),
      202,
    );
    expect((await parse(a, started.id)).status).toBe('completed');

    const checked = await answer<ImportJob>(
      send(managerA, 'GET', `/console/crm/imports/${started.id}`),
    );
    expect(checked).toMatchObject({
      state: 'ready',
      rows: { total: 4, adds: 2, changes: 0, same: 0, withErrors: 1, duplicates: 1 },
    });
    const page = await answer<{
      rows: { row: number; status: string; errors: { field: string; code: string }[] }[];
    }>(send(managerA, 'GET', `/console/crm/imports/${started.id}/rows`));
    expect(page.rows.map(({ row, status }) => [row, status])).toEqual([
      [2, 'add'],
      [3, 'error'],
      [4, 'add'],
      [5, 'duplicate'],
    ]);
    expect(page.rows[1]?.errors.map(({ field }) => field)).toEqual(['email']);
    expect(await auditRows(a, 'crm.import.previewed')).toHaveLength(1);
    expect(await count(a, `party.person WHERE email LIKE '%${tag}@example.test'`)).toBe(1);

    const key = randomUUID();
    const url = `/console/crm/imports/${started.id}/confirmation`;
    const result = await answer<{
      created: number;
      skippedErrors: number;
      skippedDuplicates: number;
    }>(send(managerA, 'POST', url, { duplicates: 'skip' }, { key }));
    expect(result).toEqual({ ...nothing, created: 2, skippedErrors: 1, skippedDuplicates: 1 });
    expect(await count(a, `party.person WHERE email LIKE '%${tag}@example.test'`)).toBe(3);
    expect(await count(a, `party.person WHERE email = 'not-an-email'`)).toBe(0);
    expect(
      await rowsOf<{ created_by: string }>(
        a,
        `SELECT created_by FROM party.person WHERE email = $1`,
        [`ada.${tag}@example.test`],
      ),
    ).toEqual([{ created_by: managerA.membershipId }]);
    const created = await auditRows(a, 'party.person.created');
    expect(created.length).toBeGreaterThanOrEqual(2);
    expect(created.every((event) => event.subject_party_id === event.entity_id)).toBe(true);
    expect(JSON.stringify(created)).not.toContain(tag);

    const replayed = await answer<typeof result>(
      send(managerA, 'POST', url, { duplicates: 'skip' }, { key }),
    );
    expect(replayed).toEqual(result);
    expect(await count(a, `party.person WHERE email LIKE '%${tag}@example.test'`)).toBe(3);
    expect((await send(managerA, 'POST', url, { duplicates: 'skip' })).statusCode).toBe(409);
  });

  it('never stores a cell a spreadsheet would run, and keeps a phone number that starts with a plus', async () => {
    const tag = randomUUID().slice(0, 8);
    const started = await answer<ImportJob>(
      start(
        managerA,
        await file(
          a,
          managerA,
          csv([
            `=1+1,Quillfeather,ada.${tag}@example.test,`,
            `Bea,@SUM(A1),bea.${tag}@example.test,`,
            `Cleo,Marsh,cleo.${tag}@example.test,+44 7700 900982`,
            `Dan,Thornwick,dan.${tag}@example.test,-1+2`,
          ]),
        ),
      ),
      202,
    );
    expect((await parse(a, started.id)).status).toBe('completed');

    const page = await answer<{
      rows: {
        row: number;
        status: string;
        values: Record<string, string>;
        errors: { field: string; code: string }[];
      }[];
    }>(send(managerA, 'GET', `/console/crm/imports/${started.id}/rows`));
    expect(page.rows.map(({ row, status }) => [row, status])).toEqual([
      [2, 'error'],
      [3, 'error'],
      [4, 'add'],
      [5, 'error'],
    ]);
    expect(page.rows.map(({ errors }) => errors)).toEqual([
      [{ field: 'given_name', code: 'formula' }],
      [{ field: 'family_name', code: 'formula' }],
      [],
      [{ field: 'phone', code: 'formula' }],
    ]);
    expect(page.rows[2]?.values['phone']).toBe('+44 7700 900982');
    const cells = await rowsOf<{ cells: Record<string, string> }>(
      a,
      'SELECT cells FROM crm.import_row WHERE job_id = $1',
      [started.id],
    );
    expect(cells.flatMap(({ cells: row }) => Object.values(row))).not.toContainEqual(
      expect.stringMatching(/^[=@]|^-1/),
    );

    const url = `/console/crm/imports/${started.id}/confirmation`;
    expect(await answer(send(managerA, 'POST', url, { duplicates: 'skip' }))).toEqual({
      ...nothing,
      created: 1,
      skippedErrors: 3,
      skippedDuplicates: 0,
    });
    expect(await count(a, `party.person WHERE email LIKE '%.${tag}@example.test'`)).toBe(1);
  });

  it('checks an organisation file as the worker, finds the name-and-postcode copy, and creates the others', async () => {
    const tag = randomUUID().slice(0, 8);
    const existing = `Quillfeather Seed Library ${tag}`;
    await asMigratorIn(a.id, (client) =>
      addOrganisation(client, a, { name: existing, address_postcode: 'NF1 2AB' }),
    );
    const form = 'charitable_incorporated_organisation';
    const text = [
      'name,legal_form,address_line1,town,postcode',
      `${existing},${form},2 Mill Lane,Northfield,NF1 2AB`,
      `Marsh Row Orchard Trust ${tag},${form},4 Row Lane,Marsh End,NF2 3CD`,
    ].join('\r\n');
    const started = await answer<ImportJob>(
      send(managerA, 'POST', '/console/crm/imports', {
        fileId: await file(a, managerA, text),
        target: 'organisation',
        headerRow: true,
        mapping: ['name', 'legal_form', 'address_line1', 'town', 'postcode'].map(
          (field, index) => ({ column: index + 1, field }),
        ),
      }),
      202,
    );
    expect((await parse(a, started.id)).status).toBe('completed');

    expect(
      await answer<ImportJob>(send(managerA, 'GET', `/console/crm/imports/${started.id}`)),
    ).toMatchObject({
      state: 'ready',
      failure: null,
      rows: { total: 2, adds: 1, changes: 0, same: 0, withErrors: 0, duplicates: 1 },
    });
    const url = `/console/crm/imports/${started.id}/confirmation`;
    expect(await answer(send(managerA, 'POST', url, { duplicates: 'skip' }))).toEqual({
      ...nothing,
      created: 1,
      skippedErrors: 0,
      skippedDuplicates: 1,
    });
    expect(await count(a, `party.organisation WHERE name LIKE '% ${tag}'`)).toBe(2);
  });

  it('creates nothing when the whole file is refused, and says why in a code', async () => {
    const started = await answer<ImportJob>(
      start(managerA, await file(a, managerA, csv(['Ada,Quillfeather,ada.none@example.test,']))),
      202,
    );
    await asMigratorIn(a.id, (client) =>
      client.query(
        `UPDATE app.file SET scan_state = 'withheld', storage_key = 'withheld/' || tenant_id || '/' || id
          WHERE id = (SELECT file_id FROM crm.import_job WHERE id = $1)`,
        [started.id],
      ),
    );
    expect((await parse(a, started.id)).status).toBe('completed');

    const failed = await answer<ImportJob>(
      send(managerA, 'GET', `/console/crm/imports/${started.id}`),
    );
    expect(failed).toMatchObject({ state: 'failed', failure: 'file_unreadable' });
    const url = `/console/crm/imports/${started.id}/confirmation`;
    expect((await send(managerA, 'POST', url, { duplicates: 'skip' })).statusCode).toBe(409);
    expect(await count(a, `party.person WHERE email = 'ada.none@example.test'`)).toBe(0);
  });

  it('answers another tenant as it answers a missing import, parses nothing for it and creates nothing', async () => {
    const started = await answer<ImportJob>(
      start(managerA, await file(a, managerA, csv(['Ada,Quillfeather,ada.cross@example.test,']))),
      202,
    );
    await parse(a, started.id);
    const gone = `/console/crm/imports/${randomUUID()}`;

    for (const [method, url, body] of [
      ['GET', `/console/crm/imports/${started.id}`, undefined],
      ['GET', `/console/crm/imports/${started.id}/rows`, undefined],
      ['POST', `/console/crm/imports/${started.id}/confirmation`, { duplicates: 'skip' }],
    ] as const) {
      const theirs = await send(managerB, method, url, body);
      const missing = await send(
        managerB,
        method,
        url.replace(`/imports/${started.id}`, gone.slice(gone.indexOf('/imports'))),
        body,
      );
      expect(theirs.statusCode).toBe(404);
      expect(withoutRequestId(theirs.body)).toBe(withoutRequestId(missing.body));
    }
    expect((await parse(b, started.id)).status).toBe('failed');
    expect(await count(b, 'crm.import_row')).toBe(0);
    expect(await count(b, 'crm.import_job')).toBe(0);
    expect(await count(a, `party.person WHERE email = 'ada.cross@example.test'`)).toBe(0);
  });
});

describe('the timeline', () => {
  const event = (tenant: Tenant, type: string, data: Record<string, string>) =>
    parseEvent({
      id: randomUUID(),
      tenantId: tenant.id,
      sequence: 1,
      occurredAt: '2026-11-02T10:00:00Z',
      requestId: randomUUID(),
      causedBy: null,
      type,
      data,
    });

  const submitted = (tenant: Tenant, s: Submission) =>
    event(tenant, 'grants.application_submitted.v1', {
      applicationId: s.application,
      roundId: s.parts.round,
      programmeId: s.programme,
      organisationId: s.parts.organisation,
      applicantPersonId: s.parts.person,
      route: 'portal',
      timing: 'on_time',
      submittedAt: '2026-11-02T10:00:00Z',
    });

  const released = (tenant: Tenant, s: Submission, decisionId: string) =>
    event(tenant, 'grants.decision_released.v1', {
      decisionId,
      applicationId: s.application,
      roundId: s.parts.round,
      organisationId: s.parts.organisation,
      recipientPersonId: s.parts.person,
      releasedAt: '2026-11-03T10:00:00Z',
    });

  const deliver = (tenant: Tenant, envelope: ReturnType<typeof event>) =>
    work('events.crm', tenant, { event: envelope });

  const timeline = (member: Member, party: string) =>
    answer<{ interactions: { kind: string; source: { entityId: string } | null }[] }>(
      send(member, 'GET', `/console/crm/parties/${party}/timeline`),
    );

  it('shows a submitted application and a released decision on the person’s timeline, once each', async () => {
    const decision = await asMigratorIn(a.id, (client) => addReleased(client, a));
    expect((await deliver(a, submitted(a, decision))).status).toBe('completed');
    expect((await deliver(a, released(a, decision, decision.decision))).status).toBe('completed');
    expect((await deliver(a, released(a, decision, decision.decision))).status).toBe('completed');

    const { interactions } = await timeline(managerA, decision.parts.person);
    expect(interactions.map(({ kind }) => kind).sort()).toEqual([
      'application_submitted',
      'decision_released',
    ]);
    expect(interactions.find(({ kind }) => kind === 'decision_released')?.source?.entityId).toBe(
      decision.decision,
    );
    expect((await timeline(managerA, decision.parts.organisation)).interactions).toHaveLength(2);
  });

  it('never shows a decision that is not released, and fails its job as not found', async () => {
    const submission = await asMigratorIn(a.id, (client) => addSubmission(client, a));
    const unreleased = await asMigratorIn(a.id, (client) =>
      insertRow(client, 'grants.decision', decisionRow(a, submission)),
    );
    const result = await deliver(a, released(a, submission, unreleased));

    expect(result).toMatchObject({ status: 'failed', output: { code: 'not_found' } });
    expect((await timeline(managerA, submission.parts.person)).interactions).toEqual([]);
    expect(
      await rowsOf(a, 'SELECT 1 FROM grants.decision WHERE id = $1 AND released_at IS NULL', [
        unreleased,
      ]),
    ).toHaveLength(1);
  });

  it('keeps the timeline inside the tenant: another tenant reads no items, and its events find no source', async () => {
    const decision = await asMigratorIn(a.id, (client) => addReleased(client, a));
    await deliver(a, released(a, decision, decision.decision));

    const theirs = await send(
      managerB,
      'GET',
      `/console/crm/parties/${decision.parts.person}/timeline`,
    );
    expect(theirs.statusCode).toBe(404);
    expect((await deliver(b, released(b, decision, decision.decision))).output).toMatchObject({
      code: 'not_found',
    });
    expect(await count(b, 'crm.interaction')).toBe(0);
  });

  it('writes nothing while crm is off for the tenant', async () => {
    await asMigratorIn(off.id, async (client) => {
      await client.query(
        `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by_kind)
         VALUES ($1, 'grants', true, 'operator')`,
        [off.id],
      );
    });
    const decision = await asMigratorIn(off.id, (client) => addReleased(client, off));
    expect((await deliver(off, released(off, decision, decision.decision))).status).toBe(
      'completed',
    );
    expect(await count(off, 'crm.interaction')).toBe(0);
  });
});
