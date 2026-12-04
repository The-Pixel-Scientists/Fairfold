// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The subject access export job against the test database as app_worker, the
// role it runs as, in the request's tenant transaction, with a fake scanner
// and an in-memory object store. The file holds the person's rows and no one
// else's, no monitoring answer, and the fixed line of ADR 0032; the job is
// bound to its tenant; a requester who lost the permission gets a failure code
// and no file. Values are invented.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { JobError, startJobSender, stopJobSender, type JobSender } from '@pixel-scientists/db/jobs';
import { subjectAccessExportSchema } from '@pixel-scientists/domain/platform/subject-access';
import { grantsSubjectData } from '@pixel-scientists/grants/server';
import { partyMergeSet, partySubjectData } from '@pixel-scientists/party/server';
import { privacySubjectData } from '@pixel-scientists/privacy/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import {
  addParts,
  applicationRow,
} from '../../../../../packages/db/test/grants/application-fixtures.ts';
import { addPerson } from '../../../../../packages/db/test/party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { jobOutputs, type JobOutputs } from '../files/job-output.ts';
import { MONITORING_NOTICE } from './export-file.ts';
import { subjectAccessJob } from './job.ts';

const MARKER = 'zz_monitoring_marker';
const contributions = [partySubjectData, grantsSubjectData, privacySubjectData];

interface Fixture {
  readonly tenant: TestTenant;
  readonly person: string;
  readonly bystander: string;
  readonly admin: string;
  readonly request: string;
}

let db: ReturnType<typeof createDatabase<unknown>>;
let sender: JobSender;
let a: Fixture;
let b: Fixture;
const objects = new Map<string, Uint8Array>();

const store = jobOutputs({
  storage: {
    put: (key, bytes) => {
      objects.set(key, bytes);
      return Promise.resolve();
    },
  },
  scan: () => Promise.resolve('clean'),
  version: () => Promise.resolve(100),
});

const requestFor = (
  client: Parameters<typeof insertRow>[0],
  tenant: TestTenant,
  admin: string,
  person: string,
  change: Record<string, unknown> = {},
) =>
  insertRow(client, 'app.job_request', {
    tenant_id: tenant.id,
    kind: 'subject_access',
    requested_by: admin,
    permission: 'privacy.requests.export',
    filters: JSON.stringify({ partyId: person }),
    field_ids: ['party.person.given_name', 'grants.application.answers'],
    output_sensitivity: 'special_category',
    request_id: randomUUID(),
    ...change,
  });

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addParts(client, tenant);
    const admin = await addMember(client, tenant);
    const bystander = await addPerson(client, tenant, { given_name: 'Bartholomew' });
    const application = await insertRow(
      client,
      'grants.application',
      applicationRow(tenant, parts),
    );
    await client.query(
      `INSERT INTO grants.monitoring_response
         (tenant_id, round_id, application_id, form_version_id, answers, privacy_notice_version)
       SELECT tenant_id, round_id, id, form_version_id, $2::jsonb, '2026-11'
         FROM grants.application WHERE id = $1`,
      [application, JSON.stringify({ f_group: MARKER })],
    );
    await insertRow(client, 'app.audit_event', {
      tenant_id: tenant.id,
      request_id: randomUUID(),
      actor_kind: 'system',
      actor_id: null,
      action: 'grants.monitoring.saved',
      entity_type: 'grants.monitoring',
      entity_id: application,
      changes: {},
      subject_party_id: parts.person,
    });
    const request = await requestFor(client, tenant, admin, parts.person);
    return { tenant, person: parts.person, bystander, admin, request };
  });
}

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_worker', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  sender = await startJobSender(db, () => undefined);
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 120_000);

afterAll(async () => {
  await stopJobSender(sender);
  await db.destroy();
});

/** The job, as the worker's wrapper runs it: in `tenant`, as app_worker. */
const run = (
  tenant: TestTenant,
  request: string,
  causingUserId: string | null = null,
  outputs: JobOutputs = store,
) =>
  withTenant(db, trustedTenantId(tenant.id), (trx) =>
    subjectAccessJob({ contributions, mergeSet: partyMergeSet, outputs }).handler(trx, {
      id: randomUUID(),
      data: { jobRequest: request },
      context: { sender, requestId: randomUUID(), causingUserId },
    }),
  );

const rowsIn = (tenant: TestTenant, text: string, values: unknown[] = []) =>
  asMigratorIn(
    tenant.id,
    async (client) => (await client.query<Record<string, unknown>>(text, values)).rows,
  );

const statusOf = async (fixture: Fixture, request = fixture.request) => {
  const [row] = await rowsIn(
    fixture.tenant,
    'SELECT status, failure_code, output_file_id FROM app.job_request WHERE id = $1',
    [request],
  );
  return row;
};

/** The failure events of a request: one per failed request, holding only the code. */
const failuresOf = (fixture: Fixture, request: string) =>
  rowsIn(
    fixture.tenant,
    `SELECT actor_kind, origin_membership_id, subject_party_id, changes
       FROM app.audit_event WHERE action = 'platform.subject_access.failed' AND entity_id = $1`,
    [request],
  );

const failedWith = (code: string, member: string, party: string | null) => [
  {
    actor_kind: 'system',
    origin_membership_id: member,
    subject_party_id: party,
    changes: { 'app.job_request.failure_code': { after: code } },
  },
];

const fileOf = (tenant: TestTenant, id: unknown): string => {
  const bytes = objects.get(`clean/${tenant.id}/${String(id)}`);
  if (!bytes) throw new Error('The output was not stored.');
  return Buffer.from(bytes).toString('utf8');
};

describe('the subject access export job', { timeout: 60_000 }, () => {
  it("makes the file of the person's rows and no one else's, with the fixed line and no monitoring answer", async () => {
    await run(a.tenant, a.request, a.admin);

    const row = await statusOf(a);
    expect(row).toMatchObject({ status: 'ready', failure_code: null });
    const text = fileOf(a.tenant, row?.['output_file_id']);
    const file = subjectAccessExportSchema.parse(JSON.parse(text));
    expect(file).toMatchObject({ tenantId: a.tenant.id, subjectPartyId: a.person });
    expect(JSON.stringify(file.modules.party)).toContain(a.person);
    expect(file.modules.platform?.['platform.notice']).toEqual([
      { 'platform.notice.text': { value: MONITORING_NOTICE, sensitivity: 'public' } },
    ]);
    expect(text).not.toContain(MARKER);
    expect(text).not.toContain(a.bystander);
    expect(text).not.toContain('Bartholomew');
    expect(text).not.toContain(b.person);
    expect(text).not.toMatch(/monitoring_response|grants\.monitoring\./);
    expect(file.modules.privacy).toBeDefined();
  });

  it('keeps the file for the member who asked, and audits the export as that member', async () => {
    const [file] = await rowsIn(
      a.tenant,
      'SELECT created_by, content_type, job_output FROM app.file WHERE id = $1',
      [(await statusOf(a))?.['output_file_id']],
    );
    expect(file).toEqual({
      created_by: a.admin,
      content_type: 'application/json',
      job_output: true,
    });
    const events = await rowsIn(
      a.tenant,
      `SELECT actor_kind, origin_membership_id, subject_party_id, changes
         FROM app.audit_event WHERE action = 'platform.subject_access.completed' AND entity_id = $1`,
      [a.request],
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor_kind: 'system',
      origin_membership_id: a.admin,
      subject_party_id: a.person,
    });
  });

  it('makes no second file when a settled request is delivered again', async () => {
    const before = objects.size;
    await run(a.tenant, a.request, a.admin);
    expect(objects.size).toBe(before);
  });

  it('is bound to its tenant: another tenant finds no request, and its transaction makes no file', async () => {
    const stored = objects.size;
    const other = await asMigratorIn(b.tenant.id, (client) =>
      requestFor(client, b.tenant, b.admin, b.person),
    );

    await expect(run(a.tenant, other)).rejects.toBeInstanceOf(JobError);
    await expect(run(b.tenant, randomUUID())).rejects.toBeInstanceOf(JobError);

    expect(objects.size).toBe(stored);
    expect(await statusOf(b, other)).toMatchObject({ status: 'queued', output_file_id: null });
    await run(b.tenant, other, b.admin);
    expect(fileOf(b.tenant, (await statusOf(b, other))?.['output_file_id'])).not.toContain(
      a.person,
    );
  });

  it('fails with a code and no file for a requester who lost the permission', async () => {
    const stored = objects.size;
    const lost = await asMigratorIn(a.tenant.id, async (client) => {
      const member = await addMember(client, a.tenant, ['reviewer']);
      return requestFor(client, a.tenant, member, a.person);
    });

    await run(a.tenant, lost);

    expect(await statusOf(a, lost)).toEqual({
      status: 'failed',
      failure_code: 'precondition_failed',
      output_file_id: null,
    });
    expect(objects.size).toBe(stored);
    const member = (
      await rowsIn(a.tenant, 'SELECT requested_by FROM app.job_request WHERE id = $1', [lost])
    )[0]?.['requested_by'];
    expect(await failuresOf(a, lost)).toEqual(
      failedWith('precondition_failed', String(member), a.person),
    );
  });

  it('fails for a requester who is not an active member, and for a permission the export does not stand under', async () => {
    const stored = objects.size;
    const [removed, other] = await asMigratorIn(a.tenant.id, async (client) => {
      const member = await addMember(client, a.tenant);
      const first = await requestFor(client, a.tenant, member, a.person);
      const second = await requestFor(client, a.tenant, a.admin, a.person, {
        permission: 'platform.audit.read',
      });
      await client.query("UPDATE app.membership SET status = 'suspended' WHERE id = $1", [member]);
      return [first, second] as const;
    });

    await run(a.tenant, removed);
    await run(a.tenant, other);

    for (const id of [removed, other]) {
      expect(await statusOf(a, id)).toMatchObject({
        status: 'failed',
        failure_code: 'precondition_failed',
      });
      const [request] = await rowsIn(
        a.tenant,
        'SELECT requested_by FROM app.job_request WHERE id = $1',
        [id],
      );
      expect(await failuresOf(a, id)).toEqual(
        failedWith('precondition_failed', String(request?.['requested_by']), a.person),
      );
    }
    expect(objects.size).toBe(stored);
  });

  it('fails with not_found for a party the tenant does not hold, and invalid_payload for a filter that names no party', async () => {
    const [unknown, malformed] = await asMigratorIn(a.tenant.id, async (client) => [
      await requestFor(client, a.tenant, a.admin, randomUUID()),
      await requestFor(client, a.tenant, a.admin, a.person, { filters: JSON.stringify({}) }),
    ]);

    await run(a.tenant, unknown);
    await run(a.tenant, malformed);

    expect(await statusOf(a, unknown)).toMatchObject({
      status: 'failed',
      failure_code: 'not_found',
    });
    expect(await statusOf(a, malformed)).toMatchObject({
      status: 'failed',
      failure_code: 'invalid_payload',
    });
    expect(await failuresOf(a, unknown)).toEqual(failedWith('not_found', a.admin, null));
    expect(await failuresOf(a, malformed)).toEqual(failedWith('invalid_payload', a.admin, null));
  });

  it('fails with internal, rolls the export back and records the event when the store throws', async () => {
    const stored = objects.size;
    const broken: JobOutputs = { store: () => Promise.reject(new Error('The store is down.')) };
    const request = await asMigratorIn(a.tenant.id, (client) =>
      requestFor(client, a.tenant, a.admin, a.person),
    );

    await run(a.tenant, request, a.admin, broken);

    expect(await statusOf(a, request)).toEqual({
      status: 'failed',
      failure_code: 'internal',
      output_file_id: null,
    });
    expect(objects.size).toBe(stored);
    expect(await failuresOf(a, request)).toEqual(failedWith('internal', a.admin, a.person));
    const completed = await rowsIn(
      a.tenant,
      `SELECT 1 FROM app.audit_event WHERE action = 'platform.subject_access.completed' AND entity_id = $1`,
      [request],
    );
    expect(completed).toHaveLength(0);
  });
});
