// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saved view CSV exports against the test database (ADR 0009, "Jobs that act
// for a user"; S12-49): the request and status handlers as app_api, and the
// job as app_worker in the tenant's transaction, for two tenants. The output
// store is a stand-in that keeps the bytes it is given; the CSV writer is the
// platform's own. Applicant text here is invented and recognisable, so a test
// can show that none reaches an audit event and no special category answer
// reaches the file.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { startJobSender, type JobSender } from '@pixel-scientists/db/jobs';
import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { permissionsFor } from '@pixel-scientists/domain/platform';
import { csvExportHandlers, makeCsvExport } from '@pixel-scientists/grants/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import {
  addParts,
  applicationRow,
  submit,
} from '../../../packages/db/test/grants/application-fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { recordAudit } from './audit/writer.ts';
import { csvExportQueue, queueCsvExport, storeCsv } from './csv-exports.ts';
import { tenantTimeZone } from './modules.ts';
import { jobOutputs, type JobOutputs } from './platform/files/index.ts';

vi.setConfig({ testTimeout: 30_000 });

const FORM = {
  sections: [
    {
      id: 's_about',
      title: 'About',
      fields: [
        { id: 'f_name', type: 'short_text', label: 'Project name', classification: 'public' },
        {
          id: 'f_health',
          type: 'long_text',
          label: 'Access needs',
          classification: 'special_category',
          audiences: 'aggregate_only',
        },
      ],
    },
  ],
};
const NAMES = ['=qzx-sum(A1)', 'Gwŷr Ŵyl hall roof'];
const HEALTH = 'qzx-health: step-free access';
const ADMIN = ['tenant_admin', 'programme_manager'];

class Refused extends Error {
  readonly status: number;
  constructor(status: number) {
    super('Refused');
    this.status = status;
  }
}

interface Funder {
  readonly tenant: TestTenant;
  readonly member: string;
  readonly colleague: string;
  readonly applications: readonly string[];
  readonly view: string;
  readonly ownedView: string;
}

type Db = ReturnType<typeof createDatabase<unknown>>;
let api: Db;
let worker: Db;
let sender: JobSender;
let a: Funder;
let b: Funder;

const files = new Map<string, { name: string; contentType: string; text: string; by: string }>();

// The platform's output store, with storage and the scanner stood in: it writes the real
// app.file row as app_worker, and this keeps what it was given.
const stored = jobOutputs({
  storage: { put: () => Promise.resolve() },
  scan: () => Promise.resolve('clean'),
  version: () => Promise.resolve(1),
});
const outputs: JobOutputs = {
  store: async (tx, output) => {
    const id = await stored.store(tx, output);
    files.set(id, {
      name: output.name,
      contentType: output.contentType,
      text: new TextDecoder().decode(output.bytes),
      by: output.createdBy,
    });
    return id;
  },
};

const handlers = csvExportHandlers({
  notFound: () => new Refused(404),
  forbidden: () => new Refused(403),
  refuse: (status) => new Refused(status),
  queueCsvExport: (...args) => queueCsvExport(sender)(...args),
});

// The time zone is read as the worker reads it, whose role may not read every column.
const job = makeCsvExport({
  tenantTimeZone,
  store: storeCsv(outputs),
});

const viewRow = (tenant: TestTenant, by: string, change: Record<string, unknown> = {}) => ({
  tenant_id: tenant.id,
  name: 'Submitted this round',
  filter: JSON.stringify({ status: 'submitted' }),
  sort: JSON.stringify({ by: 'organisation', direction: 'asc' }),
  columns: ['organisation', 'stage', 'status', 'answer.f_name', 'answer.f_health', 'owner'],
  created_by: by,
  updated_by: by,
  ...change,
});

async function addFunder(): Promise<Funder> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const member = await addMember(client, tenant, ADMIN);
    const colleague = await addMember(client, tenant, ADMIN);
    await insertRow(client, 'app.tenant_module', {
      tenant_id: tenant.id,
      module: 'grants',
      enabled: true,
      updated_by: member,
    });
    const applications: string[] = [];
    for (const name of NAMES) {
      const parts = await addParts(client, tenant);
      const form = await insertRow(client, 'grants.form_version', {
        tenant_id: tenant.id,
        round_id: parts.round,
        version: 2,
        status: 'published',
        definition: formDefinitionSchema.parse(FORM),
        published_at: new Date(),
        published_by: parts.member,
      });
      const id = await insertRow(
        client,
        'grants.application',
        applicationRow(tenant, parts, {
          form_version_id: form,
          answers: JSON.stringify({ f_name: name, f_health: HEALTH }),
        }),
      );
      await submit(client, id, parts.stages[1]);
      await client.query('UPDATE party.organisation SET name = $2 WHERE id = $1', [
        parts.organisation,
        name === NAMES[0] ? 'Aber Trust' : 'Bryn Society',
      ]);
      applications.push(id);
    }
    // A draft never appears, whatever the filters say.
    const parts = await addParts(client, tenant);
    await insertRow(client, 'grants.application', applicationRow(tenant, parts));
    await insertRow(client, 'grants.application_owner', {
      tenant_id: tenant.id,
      application_id: applications[1],
      membership_id: colleague,
      assigned_by: member,
    });
    const view = await insertRow(client, 'grants.saved_view', viewRow(tenant, member));
    const ownedView = await insertRow(
      client,
      'grants.saved_view',
      viewRow(tenant, member, {
        name: 'Owned by a colleague',
        filter: JSON.stringify({ ownerId: colleague }),
        columns: ['organisation'],
      }),
    );
    return { tenant, member, colleague, applications, view, ownedView };
  });
}

const contextOf = (membership: string, roles: readonly string[] = ADMIN) => ({
  requestId: randomUUID(),
  membership: { id: membership, permissions: new Set(permissionsFor([...roles], 'console')) },
});

const inApi = <T>(funder: Funder, work: Parameters<typeof withTenant<unknown, T>>[2]) =>
  withTenant(api, trustedTenantId(funder.tenant.id), work);

const request = (funder: Funder, viewId: string, member = funder.member, roles?: string[]) =>
  inApi(funder, (tx) =>
    handlers.requestCsvExport({
      tx,
      context: contextOf(member, roles),
      input: { body: { viewId } },
    }),
  );

const status = (funder: Funder, requestId: string, member = funder.member) =>
  inApi(funder, (tx) =>
    handlers.readCsvExport({ tx, context: contextOf(member), input: { params: { requestId } } }),
  );

const runJob = (funder: Funder, requestId: string) =>
  withTenant(worker, trustedTenantId(funder.tenant.id), (trx) => {
    const actor = { kind: 'job', jobId: randomUUID(), originMembershipId: funder.member } as const;
    return job(trx, {
      jobRequestId: requestId,
      audit: (event) => recordAudit(trx, actor, event),
    });
  });

const rows = <T>(funder: Funder, text: string, values: unknown[] = []) =>
  asMigratorIn(funder.tenant.id, async (client) => (await client.query(text, values)).rows as T[]);

async function fileOf(funder: Funder, requestId: string) {
  const answer = await status(funder, requestId);
  if (answer.status !== 'ready') throw new Error(`The export is ${JSON.stringify(answer)}.`);
  const file = files.get(answer.fileId);
  if (file === undefined) throw new Error('No file was stored.');
  return file;
}

beforeAll(async () => {
  // Each role written out, so the check that no test connects as app_auth can read it.
  const apiSettings = databaseSettings('app_api', 4);
  api = createDatabase<unknown>({
    host: apiSettings.host,
    port: apiSettings.port,
    database: apiSettings.database,
    password: apiSettings.password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-api-tests',
  });
  const workerSettings = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    password: workerSettings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-api-tests',
  });
  sender = await startJobSender(api, () => undefined);
  a = await addFunder();
  b = await addFunder();
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('asking for a CSV export', () => {
  it('writes the request, its audit event and one job, holding the view id alone', async () => {
    const { requestId } = await request(a, a.view);
    const [row] = await rows<{
      kind: string;
      requested_by: string;
      permission: string;
      field_ids: string[];
      output_sensitivity: string;
      filters: Record<string, unknown>;
    }>(a, 'SELECT * FROM app.job_request WHERE id = $1', [requestId]);
    expect(row).toMatchObject({
      kind: 'view_csv_export',
      requested_by: a.member,
      permission: 'grants.applications.export',
      filters: { viewId: a.view },
    });
    // The special category question is never in the field list.
    expect(row?.field_ids).toContain('f_name');
    expect(row?.field_ids).not.toContain('f_health');
    expect(row?.field_ids).toContain('party.organisation.name');

    const events = await rows<{ action: string; changes: unknown }>(
      a,
      "SELECT action, changes FROM app.audit_event WHERE action = 'grants.export.requested'",
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain('qzx');

    const queued = await rows<{ data: Record<string, unknown> }>(
      a,
      "SELECT data FROM pgboss.job WHERE name = $1 AND data ->> 'jobRequest' = $2",
      [csvExportQueue.name, requestId],
    );
    expect(queued).toHaveLength(1);
  });

  it('lets a programme manager ask with no other role', async () => {
    const { requestId } = await request(a, a.view, a.member, ['programme_manager']);
    expect(requestId).toEqual(expect.any(String));
  });

  it("refuses a member who cannot read applications, and another funder's view", async () => {
    await expect(request(a, a.view, a.member, ['tenant_admin'])).rejects.toMatchObject({
      status: 403,
    });
    await expect(request(a, b.view)).rejects.toMatchObject({ status: 404 });
  });

  it('answers the request to the member who asked alone', async () => {
    const { requestId } = await request(a, a.view);
    expect(await status(a, requestId)).toMatchObject({ id: requestId, status: 'queued' });
    await expect(status(a, requestId, a.colleague)).rejects.toMatchObject({ status: 404 });
    await expect(status(b, requestId, b.member)).rejects.toMatchObject({ status: 404 });
  });
});

describe('the export job', () => {
  it("makes the view's rows as CSV, in its order, with formulas escaped and no special category answer", async () => {
    const { requestId } = await request(a, a.view);
    expect(await runJob(a, requestId)).toBe('done');
    const file = await fileOf(a, requestId);
    expect(file.contentType).toBe('text/csv');
    expect(file.by).toBe(a.member);
    expect(file.name).toMatch(/^saved-view-\d{4}-\d{2}-\d{2}\.csv$/);

    const lines = file.text
      .replace(/^\uFEFF/, '')
      .trimEnd()
      .split('\r\n');
    // The special category question's column is left out, not left empty.
    expect(lines[0]).toBe('Application id,Organisation,Stage,Status,Project name,Owner');
    expect(lines).toHaveLength(3);
    // Sorted by organisation: Aber Trust, then Bryn Society.
    expect(lines[1]).toMatch(
      new RegExp(`^${a.applications[0] ?? ''},Aber Trust,Review,Submitted,'=qzx-sum\\(A1\\),$`),
    );
    expect(
      lines[2]?.startsWith(
        `${a.applications[1] ?? ''},Bryn Society,Review,Submitted,Gwŷr Ŵyl hall roof,`,
      ),
    ).toBe(true);
    expect(file.text).not.toContain(HEALTH);

    const events = await rows<{ action: string; changes: Record<string, unknown> }>(
      a,
      "SELECT action, changes FROM app.audit_event WHERE action = 'platform.document.generated' AND entity_id = $1",
      [requestId],
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain('qzx');
  });

  it("applies the view's owner filter", async () => {
    const { requestId } = await request(a, a.ownedView);
    await runJob(a, requestId);
    const lines = (await fileOf(a, requestId)).text.trimEnd().split('\r\n');
    expect(lines.slice(1)).toEqual([`${a.applications[1] ?? ''},Bryn Society`]);
  });

  it("applies the view's outcome, search and organisation filters, as the list on screen does", async () => {
    const [declined, undecided] = a.applications;
    const views = await asMigratorIn(a.tenant.id, async (client) => {
      const { rows: found } = await client.query<{ organisation_id: string }>(
        'SELECT organisation_id FROM grants.application WHERE id = $1',
        [declined],
      );
      const decision = await insertRow(client, 'grants.decision', {
        tenant_id: a.tenant.id,
        application_id: declined,
        outcome: 'declined',
        recorded_by: a.member,
        created_by: a.member,
        updated_by: a.member,
      });
      await client.query('UPDATE grants.decision SET released_by = $2 WHERE id = $1', [
        decision,
        a.member,
      ]);
      const view = (name: string, filter: Record<string, unknown>) =>
        insertRow(
          client,
          'grants.saved_view',
          viewRow(a.tenant, a.member, {
            name,
            filter: JSON.stringify(filter),
            columns: ['organisation'],
          }),
        );
      return {
        declined: await view('Turned down', { outcome: 'declined' }),
        accepted: await view('Awarded', { outcome: 'accepted' }),
        none: await view('No decision sent', { outcome: 'none' }),
        named: await view('Named Bryn', { q: 'bryn' }),
        organisation: await view('One organisation', {
          organisationId: found[0]?.organisation_id,
        }),
      };
    });
    const linesOf = async (viewId: string) => {
      const { requestId } = await request(a, viewId);
      await runJob(a, requestId);
      return (await fileOf(a, requestId)).text.trimEnd().split('\r\n').slice(1);
    };

    expect(await linesOf(views.declined)).toEqual([`${declined ?? ''},Aber Trust`]);
    expect(await linesOf(views.accepted)).toEqual([]);
    expect(await linesOf(views.none)).toEqual([`${undecided ?? ''},Bryn Society`]);
    expect(await linesOf(views.named)).toEqual([`${undecided ?? ''},Bryn Society`]);
    expect(await linesOf(views.organisation)).toEqual([`${declined ?? ''},Aber Trust`]);
  });

  it('runs only once, so a second delivery changes nothing', async () => {
    const { requestId } = await request(a, a.ownedView);
    await runJob(a, requestId);
    const first = await status(a, requestId);
    expect(await runJob(a, requestId)).toBe('done');
    expect(await status(a, requestId)).toEqual(first);
  });

  it('fails with a code and makes no file when the requester can no longer read applications', async () => {
    const { requestId } = await request(a, a.ownedView, a.colleague);
    await asMigratorIn(a.tenant.id, (client) =>
      client.query("UPDATE app.membership SET roles = '{tenant_admin}' WHERE id = $1", [
        a.colleague,
      ]),
    );
    try {
      const before = files.size;
      expect(await runJob(a, requestId)).toBe('done');
      expect(files.size).toBe(before);
      const [row] = await rows<{ status: string; failure_code: string }>(
        a,
        'SELECT status, failure_code FROM app.job_request WHERE id = $1',
        [requestId],
      );
      expect(row).toEqual({ status: 'failed', failure_code: 'requester_cannot_read' });
    } finally {
      await asMigratorIn(a.tenant.id, (client) =>
        client.query('UPDATE app.membership SET roles = $2 WHERE id = $1', [a.colleague, ADMIN]),
      );
    }
  });

  it('fails with not found when the view was deleted', async () => {
    const view = await asMigratorIn(a.tenant.id, (client) =>
      insertRow(client, 'grants.saved_view', viewRow(a.tenant, a.member, { name: 'Brief view' })),
    );
    const { requestId } = await request(a, view);
    await asMigratorIn(a.tenant.id, (client) =>
      client.query('DELETE FROM grants.saved_view WHERE id = $1', [view]),
    );
    await runJob(a, requestId);
    expect(await status(a, requestId)).toMatchObject({
      status: 'failed',
      failureCode: 'not_found',
    });
  });

  it("is missing in another funder's tenant", async () => {
    const { requestId } = await request(a, a.view);
    expect(await runJob(b, requestId)).toBe('missing');
  });
});
