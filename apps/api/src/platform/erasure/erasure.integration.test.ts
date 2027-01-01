// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Erasure through the whole API against the test database (ADR 0027): the
// request and status routes as app_api for two tenants, and the job as
// app_worker in a tenant's transaction. Who may ask, the step-up window, the
// same 404 for every party that cannot be erased, one erasure for retries and
// repeats, the ledger and audit trail, a module that is switched off, a
// contribution that fails, and nothing crossing tenants.

import { randomBytes, randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { grantsErasure } from '@pixel-scientists/grants/server';
import {
  partyErasure,
  partyErasureTarget,
  partyPersonalData,
} from '@pixel-scientists/party/server';
import { privacyHold } from '@pixel-scientists/privacy/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asWarehouseReader } from '../../../../../packages/db/src/operator.ts';
import { trustedTenantId } from '../../../../../packages/db/src/tenant-context.ts';
import {
  connectionSettings,
  databaseSettings,
  withClient,
} from '../../../../../packages/db/test/connect.ts';
import {
  addFile,
  addParts,
  applicationRow,
} from '../../../../../packages/db/test/grants/application-fixtures.ts';
import {
  askRow,
  declarationRow,
  giftRow,
} from '../../../../../packages/db/test/fundraising/fixtures.ts';
import {
  addGovernanceParts,
  attendanceRow,
  interestRow,
  seatRow,
} from '../../../../../packages/db/test/governance/fixtures.ts';
import { addOrganisation } from '../../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestUser,
  insertRow,
  outcome,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../../test/modules-on.ts';
import {
  rowsOf,
  startProgrammeApi,
  type Problem,
  type ProgrammeApi,
} from '../../../test/programme-api.ts';
import { addMember, type Member } from '../../../test/settings-api.ts';
import { noUploadStorage } from '../../../test/uploads.ts';
import { createAuth, loadAuthSettings, type Auth } from '../../auth/index.ts';
import { Secret } from '../../config.ts';
import { createLogger } from '../../logger.ts';
import { composedFor, composeModules, erasureContributions } from '../../modules.ts';
import { workerModuleJobs } from '../../worker/module-jobs.ts';
import { schedules } from '../../worker/schedules.ts';
import { sweepTenant } from '../files/index.ts';
import { erasureJob, heldBy, type Contribution } from './index.ts';

vi.setConfig({ testTimeout: 30_000 });

const FORM = {
  sections: [
    {
      id: 's_about',
      title: 'About the applicant',
      fields: [
        { id: 'f_name', type: 'short_text', label: 'Project name', classification: 'public' },
        { id: 'f_story', type: 'long_text', label: 'Your story', classification: 'personal' },
        {
          id: 'f_health',
          type: 'long_text',
          label: 'Any access needs',
          classification: 'special_category',
          audiences: 'aggregate_only',
        },
      ],
    },
  ],
};
const ANSWERS = { f_name: 'Hall roof', f_story: 'Born in Leeds', f_health: 'Step-free access' };
const path = '/console/erasure-requests';
const MONITORING_COUNT = 'grants.monitoring_response.id';

interface Applicant {
  readonly person: string;
  readonly application: string;
  readonly file: string;
}

interface Status {
  id: string;
  status: string;
  counts?: Record<string, number>;
  failureCode?: string;
}

let t: ProgrammeApi;
let adminB: Member;
let auth: Auth;
let worker: ReturnType<typeof createDatabase<unknown>>;
let applicantB: Applicant;

/** A person with a pinned form, an application with personal, special category and public answers and a linked file, and an earlier audit event. */
async function addApplicant(tenant: TestTenant, userId?: string): Promise<Applicant> {
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addParts(client, tenant);
    await client.query(
      `UPDATE party.person SET given_name = 'Ada', family_name = 'Lovelace', phone = '07700900123',
              user_id = $2 WHERE id = $1`,
      [parts.person, userId ?? null],
    );
    const form = await insertRow(client, 'grants.form_version', {
      tenant_id: tenant.id,
      round_id: parts.round,
      version: 2,
      status: 'published',
      definition: FORM,
      published_at: new Date(),
      published_by: parts.member,
    });
    const application = await insertRow(
      client,
      'grants.application',
      applicationRow(tenant, parts, { form_version_id: form, answers: JSON.stringify(ANSWERS) }),
    );
    const file = await addFile(client, tenant, parts.member);
    await insertRow(client, 'grants.application_file', {
      tenant_id: tenant.id,
      application_id: application,
      file_id: file,
      field_id: 'f_accounts',
      created_by: parts.member,
    });
    await insertRow(client, 'app.audit_event', {
      tenant_id: tenant.id,
      request_id: randomUUID(),
      actor_kind: 'user',
      actor_id: parts.member,
      action: 'party.person.updated',
      entity_type: 'party.person',
      entity_id: parts.person,
      subject_party_id: parts.person,
      changes: JSON.stringify({}),
    });
    return { person: parts.person, application, file };
  });
}

beforeAll(async () => {
  const { host, port, database, password } = connectionSettings('app_api');
  auth = createAuth(
    loadAuthSettings({
      TPS_DEV: '1',
      TPS_DB_HOST: host,
      TPS_AUTH_SECRET: randomBytes(32).toString('base64url'),
      TPS_DB_APP_AUTH_PASSWORD: connectionSettings('app_auth').password,
      TPS_CONSOLE_ORIGIN: 'https://console.example.org',
      TPS_PORTAL_ORIGIN: 'https://apply.example.org',
    }),
    {
      database: { host, port, database, password: new Secret(password) },
      log: createLogger({ level: 'silent' }),
      sender: { send: () => Promise.reject(new Error('An erasure sends no email.')) },
      commonPasswords: new Set(['synthetic']),
    },
  );
  t = await startProgrammeApi('41110', undefined, undefined, () => ({ auth }));
  adminB = await addMember(t.tenantB, 'console', 'tenant_admin');
  const settings = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    password: settings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-api-tests',
  });
  applicantB = await addApplicant(t.tenantB);
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await t.close();
  await auth.close();
});

const ask = (
  member: Member | undefined,
  partyId: string,
  change: object = {},
  at: Date | null = new Date(),
  key: string = randomUUID(),
) =>
  t.send(
    member,
    'POST',
    path,
    { partyId, reason: 'subject_request', confirm: true, ...change },
    member?.app,
    at,
    key,
  );

const requested = async (partyId: string, member: Member = t.adminA): Promise<string> => {
  const response = await ask(member, partyId);
  expect(response.statusCode, response.body).toBe(202);
  return response.json<{ requestId: string }>().requestId;
};

const statusOf = async (member: Member, requestId: string): Promise<Status> => {
  const response = await t.send(member, 'GET', `${path}/${requestId}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Status>();
};

/** The job, as the worker's wrapper runs it: in the tenant, as app_worker. */
const runJob = (
  tenant: TestTenant,
  requestId: string,
  contributions: readonly Contribution[] = erasureContributions(),
) =>
  withTenant(worker, trustedTenantId(tenant.id), (trx) =>
    erasureJob({ contributions, held: heldBy([privacyHold]), target: partyErasureTarget }).handler(
      trx,
      {
        id: randomUUID(),
        data: { jobRequest: requestId },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: t.adminA.membershipId },
      },
    ),
  );

/** The same account's applicant membership of another tenant. */
const membershipIn = (tenant: TestTenant, userId: string) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.membership', {
      tenant_id: tenant.id,
      user_id: userId,
      roles: ['applicant'],
    }),
  );
const statusIn = (tenant: TestTenant, membershipId: string) =>
  rowsOf<{ status: string }>(tenant, 'SELECT status FROM app.membership WHERE id = $1', [
    membershipId,
  ]).then((rows) => rows[0]?.status);

/** A live portal session of the account's in a tenant, by its token's hash. */
async function signedIn(userId: string, tenant: TestTenant): Promise<Buffer> {
  const hash = randomBytes(32);
  await rowsOf(
    tenant,
    `INSERT INTO auth.session (user_id, token_hash, app, active_tenant_id, mfa_state, expires_at)
     VALUES ($1, $2, 'portal', $3, 'not_required', now() + interval '1 hour') RETURNING 1`,
    [userId, hash, tenant.id],
  );
  return hash;
}
const signedOut = (hash: Buffer) =>
  rowsOf<{ revoked: boolean }>(
    t.tenantA,
    'SELECT revoked_at IS NOT NULL AS revoked FROM auth.session WHERE token_hash = $1',
    [hash],
  ).then((rows) => rows[0]?.revoked);

const requestsFor = (party: string) =>
  rowsOf(t.tenantA, "SELECT 1 FROM app.job_request WHERE filters ->> 'partyId' = $1", [party]);
const personRow = (tenant: TestTenant, id: string) =>
  rowsOf<{ given_name: string | null; email: string; user_id: string | null }>(
    tenant,
    'SELECT given_name, email, user_id FROM party.person WHERE id = $1',
    [id],
  ).then((rows) => rows[0]);
const answersOf = (tenant: TestTenant, id: string) =>
  rowsOf<{ answers: Record<string, string> }>(
    tenant,
    'SELECT answers FROM grants.application WHERE id = $1',
    [id],
  ).then((rows) => rows[0]?.answers);
const ledger = (tenant: TestTenant, id: string) =>
  rowsOf<{ kind: string }>(
    tenant,
    'SELECT kind FROM app.erasure_ledger WHERE subject_party_id = $1 ORDER BY kind',
    [id],
  ).then((rows) => rows.map((row) => row.kind));
const fileOf = (id: string) =>
  rowsOf<{ name: string; sha256: Buffer | null; storage_key: string | null; erased: boolean }>(
    t.tenantA,
    'SELECT name, sha256, storage_key, erased_at IS NOT NULL AS erased FROM app.file WHERE id = $1',
    [id],
  ).then((rows) => rows[0]);
const linksTo = (file: string) =>
  rowsOf(t.tenantA, 'SELECT 1 FROM grants.application_file WHERE file_id = $1', [file]);
const eventsOf = (tenant: TestTenant, action: string) =>
  rowsOf<{ entity_id: string; actor_id: string | null; subject_party_id: string | null }>(
    tenant,
    'SELECT entity_id, actor_id, subject_party_id FROM app.audit_event WHERE action = $1',
    [action],
  );

describe('who may ask', () => {
  it('refuses a member without the erasure permission, an applicant and a signed-out caller, and writes nothing', async () => {
    const { person } = await addApplicant(t.tenantA);
    for (const member of [t.managerA, t.reviewerA, t.applicantA]) {
      expect((await ask(member, person)).statusCode).toBe(403);
      expect((await t.send(member, 'GET', `${path}/${randomUUID()}`)).statusCode).toBe(403);
    }
    expect((await ask(undefined, person)).statusCode).toBe(401);
    expect(await requestsFor(person)).toEqual([]);
  });

  it('asks for a recent sign-in, and writes nothing without one', async () => {
    const { person, application } = await addApplicant(t.tenantA);
    expect((await ask(t.adminA, person, {}, null)).statusCode).toBe(403);
    const old = new Date(Date.now() - 6 * 60_000);
    expect((await ask(t.adminA, person, {}, old)).statusCode).toBe(403);
    expect(await requestsFor(person)).toEqual([]);
    expect(await answersOf(t.tenantA, application)).toEqual(ANSWERS);
  });

  it('re-validates the body: a missing or false confirmation, an unknown reason and extra keys are refused', async () => {
    const { person } = await addApplicant(t.tenantA);
    for (const change of [
      { confirm: false },
      { confirm: 'true' },
      { confirm: undefined },
      { reason: 'because' },
      { reason: undefined },
      { tenantId: t.tenantB.id },
      { requestedBy: t.adminA.membershipId },
    ]) {
      expect((await ask(t.adminA, person, change)).statusCode, JSON.stringify(change)).toBe(400);
    }
    expect((await ask(t.adminA, 'not-an-id')).statusCode).toBe(400);
    expect(await requestsFor(person)).toEqual([]);
    expect(await statusIn(t.tenantA, t.managerA.membershipId)).toBe('active');
  });

  it('refuses a person who is staff on one record and an applicant on another merged into it, and signs neither out', async () => {
    const applicant = await addMember(t.tenantA, 'portal', 'applicant');
    const staff = await addMember(t.tenantA, 'console', 'reviewer');
    const { person } = await addApplicant(t.tenantA, staff.userId);
    const { person: merged } = await addApplicant(t.tenantA, applicant.userId);
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1", [
        merged,
        person,
      ]),
    );

    expect((await ask(t.adminA, person)).statusCode).toBe(409);
    expect(await statusIn(t.tenantA, applicant.membershipId)).toBe('active');
    expect(await requestsFor(person)).toEqual([]);
  });
});

describe('a party that cannot be erased', () => {
  it('answers one 404 for an unknown id, another tenant’s person and an organisation, never echoing the id', async () => {
    const organisation = await asMigratorIn(t.tenantA.id, (client) =>
      addOrganisation(client, t.tenantA),
    );
    const ids = [randomUUID(), applicantB.person, organisation];
    const answers = await Promise.all(ids.map((id) => ask(t.adminA, id)));

    for (const [index, response] of answers.entries()) {
      expect(response.statusCode).toBe(404);
      expect(response.body).not.toContain(ids[index]);
    }
    expect(new Set(answers.map((response) => response.json<Problem>().detail)).size).toBe(1);
    expect(await rowsOf(t.tenantB, "SELECT 1 FROM app.job_request WHERE kind = 'erasure'")).toEqual(
      [],
    );
  });

  it('answers the same 404 for a person already erased', async () => {
    const { person } = await addApplicant(t.tenantA);
    await runJob(t.tenantA, await requested(person));

    const again = await ask(t.adminA, person);
    expect(again.statusCode).toBe(404);
    expect(again.body).not.toContain(person);
  });

  it('refuses a member of staff with a problem that says to remove the membership first', async () => {
    const { person } = await addApplicant(t.tenantA, t.managerA.userId);
    const response = await ask(t.adminA, person);

    expect(response.statusCode).toBe(409);
    expect(response.json<Problem>().detail).toContain('Remove their membership first');
    expect(response.body).not.toContain(person);
    expect(await requestsFor(person)).toEqual([]);
  });
});

describe('asking', () => {
  it('records who asked and queues one job holding ids only, and a retry answers the same request', async () => {
    const { person } = await addApplicant(t.tenantA);
    const key = randomUUID();
    const first = await ask(t.adminA, person, {}, new Date(), key);
    const retry = await ask(t.adminA, person, {}, new Date(), key);

    expect(first.statusCode).toBe(202);
    expect(retry.statusCode).toBe(202);
    const { requestId } = first.json<{ requestId: string }>();
    expect(retry.json()).toEqual({ requestId });
    expect(
      await rowsOf(
        t.tenantA,
        "SELECT kind, requested_by, permission, status, filters FROM app.job_request WHERE filters ->> 'partyId' = $1",
        [person],
      ),
    ).toEqual([
      {
        kind: 'erasure',
        requested_by: t.adminA.membershipId,
        permission: 'platform.erasure.request',
        status: 'queued',
        filters: { partyId: person, reason: 'subject_request' },
      },
    ]);
    const jobs = await withClient('migrator', (client) =>
      client.query<{ data: Record<string, string> }>(
        "SELECT data FROM pgboss.job WHERE name = 'platform.erasure' AND data ->> 'jobRequest' = $1",
        [requestId],
      ),
    );
    expect(jobs.rows).toHaveLength(1);
    expect(Object.keys(jobs.rows[0]?.data ?? {}).sort()).toEqual([
      'causingUserId',
      'jobRequest',
      'requestId',
      'tenantId',
    ]);
    expect(await eventsOf(t.tenantA, 'platform.erasure.requested')).toContainEqual(
      expect.objectContaining({ entity_id: requestId, actor_id: t.adminA.membershipId }),
    );
    expect(await statusOf(t.adminA, requestId)).toMatchObject({ id: requestId, status: 'queued' });
    expect(await personRow(t.tenantA, person)).toMatchObject({ given_name: 'Ada' });
  });
});

describe('the erasure', () => {
  it('anonymises the person and clears their personal and special category answers, keeping the rest', async () => {
    const { person, application, file } = await addApplicant(t.tenantA);
    const eventsAbout = () =>
      rowsOf(t.tenantA, 'SELECT * FROM app.audit_event WHERE subject_party_id = $1 ORDER BY id', [
        person,
      ]);
    const before = await eventsAbout();
    const requestId = await requested(person);
    await runJob(t.tenantA, requestId);

    expect(await personRow(t.tenantA, person)).toEqual({
      given_name: null,
      email: `${person}@erased.invalid`,
      user_id: null,
    });
    const [party] = await rowsOf<{ status: string; erased_at: Date | null }>(
      t.tenantA,
      'SELECT status, erased_at FROM party.party WHERE id = $1',
      [person],
    );
    expect(party?.status).toBe('erased');
    expect(party?.erased_at).not.toBeNull();
    expect(await answersOf(t.tenantA, application)).toEqual({ f_name: 'Hall roof' });
    expect(await fileOf(file)).toEqual({
      name: 'Erased file',
      sha256: null,
      storage_key: null,
      erased: true,
    });
    expect(await linksTo(file)).toHaveLength(1);
    expect(await ledger(t.tenantA, person)).toEqual(['party_erased', 'subject_key_destroyed']);

    const done = await statusOf(t.adminA, requestId);
    expect(done).toMatchObject({
      status: 'done',
      counts: { 'party.party': 1, 'party.person': 1, 'grants.application': 1, 'app.file': 1 },
    });
    expect(JSON.stringify(done)).not.toContain(person);
    expect(await eventsOf(t.tenantA, 'platform.erasure.completed')).toContainEqual(
      expect.objectContaining({ entity_id: requestId, subject_party_id: person }),
    );
    // Every earlier event about the person is as it was, and the app role still cannot change one.
    const after = await eventsAbout();
    for (const event of before) expect(after).toContainEqual(event);
    const refused = await asRoleIn('app_api', t.tenantA.id, async (client) => [
      await outcome(client, "UPDATE app.audit_event SET action = 'x' WHERE subject_party_id = $1", [
        person,
      ]),
      await outcome(client, 'DELETE FROM app.audit_event WHERE subject_party_id = $1', [person]),
    ]);
    expect(refused).toEqual(['42501', '42501']);
  });

  it('leaves an audit log that still opens, with what was erased in it', async () => {
    const { person } = await addApplicant(t.tenantA);
    await runJob(t.tenantA, await requested(person));

    const response = await t.send(t.adminA, 'GET', `/console/audit-events?entityId=${person}`);
    expect(response.statusCode).toBe(200);
    expect(
      response
        .json<{ events: { action: string; changes: unknown }[] }>()
        .events.find((event) => event.action === 'party.party.erased')?.changes,
    ).toMatchObject({
      'app.job_request.reason': { after: 'subject_request' },
      'party.person.id': { after: 1 },
    });
  });

  it('deletes the monitoring answers and shows their count only to a reader who may disclose monitoring', async () => {
    const { person, application } = await addApplicant(t.tenantA);
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        `INSERT INTO grants.monitoring_response
                (tenant_id, round_id, application_id, form_version_id, answers, privacy_notice_version)
         SELECT tenant_id, round_id, id, form_version_id, '{"f_health":"Prefer not to say"}', '2026-10'
           FROM grants.application WHERE id = $1`,
        [application],
      ),
    );
    const userId = await createTestUser();
    const lead: Member = {
      userId,
      tenant: t.tenantA,
      app: 'console',
      membershipId: await asMigratorIn(t.tenantA.id, (client) =>
        insertRow(client, 'app.membership', {
          tenant_id: t.tenantA.id,
          user_id: userId,
          roles: ['tenant_admin', 'data_protection_lead'],
        }),
      ),
    };
    const requestId = await requested(person);
    await runJob(t.tenantA, requestId);

    expect(
      await rowsOf(
        t.tenantA,
        'SELECT 1 FROM grants.monitoring_response WHERE application_id = $1',
        [application],
      ),
    ).toHaveLength(0);
    const logged = (member: Member) =>
      t
        .send(member, 'GET', `/console/audit-events?entityId=${requestId}`)
        .then((response) =>
          response.json<{ events: { action: string; changes: Record<string, unknown> }[] }>(),
        );

    const withoutRight = await statusOf(t.adminA, requestId);
    expect(withoutRight.counts).not.toHaveProperty('grants.monitoring_response');
    expect(withoutRight.counts).toMatchObject({ 'grants.application': 1 });
    const forAdmin = (await logged(t.adminA)).events.find(
      (event) => event.action === 'platform.erasure.completed',
    );
    expect(forAdmin?.changes).not.toHaveProperty(MONITORING_COUNT);
    expect(forAdmin?.changes).toHaveProperty('grants.application.id');

    expect((await statusOf(lead, requestId)).counts).toMatchObject({
      'grants.monitoring_response': 1,
    });
    const forLead = (await logged(lead)).events.find(
      (event) => event.action === 'platform.erasure.completed',
    );
    expect(forLead?.changes).toHaveProperty(MONITORING_COUNT, { after: 1 });
  });

  it('does not change an outcome: the application keeps its status, round and form version', async () => {
    const { person, application } = await addApplicant(t.tenantA);
    const read = () =>
      rowsOf(
        t.tenantA,
        'SELECT status, round_id, form_version_id FROM grants.application WHERE id = $1',
        [application],
      );
    const before = await read();
    await runJob(t.tenantA, await requested(person));

    expect(await read()).toEqual(before);
  });

  it('leaves no object for the sweep to keep: the erased file’s row points at nothing, so the sweep deletes it', async () => {
    const { person, file } = await addApplicant(t.tenantA);
    const key = `clean/${t.tenantA.id}/${file}`;
    await runJob(t.tenantA, await requested(person));

    const deleted: string[] = [];
    const removal = {
      versioned: () => Promise.resolve(false),
      list: async function* (prefix: string) {
        await Promise.resolve();
        if (key.startsWith(prefix)) yield key;
      },
      head: () => Promise.resolve(new Date(Date.now() - 2 * 3_600_000)),
      delete: (found: string) => {
        deleted.push(found);
        return Promise.resolve();
      },
    };
    await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      sweepTenant(trx, { removal, uploads: noUploadStorage }, t.tenantA.id),
    );

    expect(deleted).toEqual([key]);
  });

  it('erases once for two requests with different keys: one party event and one row for each ledger kind', async () => {
    const { person } = await addApplicant(t.tenantA);
    const first = await requested(person);
    const second = await requested(person);
    expect(second).not.toBe(first);
    await runJob(t.tenantA, first);
    await runJob(t.tenantA, second);

    expect(await ledger(t.tenantA, person)).toEqual(['party_erased', 'subject_key_destroyed']);
    expect(
      await rowsOf(
        t.tenantA,
        "SELECT 1 FROM app.audit_event WHERE action = 'party.party.erased' AND entity_id = $1",
        [person],
      ),
    ).toHaveLength(1);
    expect(await statusOf(t.adminA, second)).toMatchObject({
      status: 'done',
      counts: { 'party.party': 0, 'grants.application': 0 },
    });
  });

  it('does nothing when the same delivery arrives twice', async () => {
    const { person } = await addApplicant(t.tenantA);
    const requestId = await requested(person);
    await runJob(t.tenantA, requestId);
    await runJob(t.tenantA, requestId);

    const completed = await eventsOf(t.tenantA, 'platform.erasure.completed');
    expect(completed.filter((event) => event.entity_id === requestId)).toHaveLength(1);
  });

  it('clears the answers while the grants module is switched off', async () => {
    const { person, application } = await addApplicant(t.tenantA);
    await switchModule(t.tenantA, 'grants', false);
    try {
      await runJob(t.tenantA, await requested(person));
    } finally {
      await switchModule(t.tenantA, 'grants', true);
    }

    expect(await answersOf(t.tenantA, application)).toEqual({ f_name: 'Hall roof' });
  });

  it('rolls everything back when a contribution fails, and marks the request failed with a code and an event', async () => {
    const { person, application, file } = await addApplicant(t.tenantA);
    const requestId = await requested(person);
    const failing: Contribution = {
      module: 'crm',
      erase: () => Promise.reject(new Error('The crm module failed for Ada Lovelace.')),
    };

    await runJob(t.tenantA, requestId, [...erasureContributions(), failing]);

    expect(await personRow(t.tenantA, person)).toMatchObject({ given_name: 'Ada' });
    expect(await answersOf(t.tenantA, application)).toEqual(ANSWERS);
    expect(await fileOf(file)).toMatchObject({ name: 'Accounts 2025.pdf', erased: false });
    expect(await ledger(t.tenantA, person)).toEqual([]);
    expect(
      await rowsOf(t.tenantA, 'SELECT 1 FROM app.subject_key WHERE subject_party_id = $1', [
        person,
      ]),
    ).toEqual([]);
    expect(await eventsOf(t.tenantA, 'platform.erasure.completed')).not.toContainEqual(
      expect.objectContaining({ entity_id: requestId }),
    );
    const status = await statusOf(t.adminA, requestId);
    expect(status).toMatchObject({ status: 'failed', failureCode: 'internal' });
    expect(JSON.stringify(status)).not.toContain('Lovelace');
    const failed = await rowsOf(
      t.tenantA,
      "SELECT subject_party_id, changes FROM app.audit_event WHERE action = 'platform.erasure.failed' AND entity_id = $1",
      [requestId],
    );
    expect(failed).toEqual([
      {
        subject_party_id: person,
        changes: { 'app.job_request.failure_code': { after: 'internal' } },
      },
    ]);
  });

  it('erases a person who signs in to the portal, ending their membership here and nowhere else', async () => {
    const member = await addMember(t.tenantA, 'portal', 'applicant');
    const elsewhere = await membershipIn(t.tenantB, member.userId);
    const { person, application } = await addApplicant(t.tenantA, member.userId);
    const [here, there] = [
      await signedIn(member.userId, t.tenantA),
      await signedIn(member.userId, t.tenantB),
    ];

    const requestId = await requested(person);
    expect(await statusIn(t.tenantA, member.membershipId)).toBe('removed');
    expect(await statusIn(t.tenantB, elsewhere)).toBe('active');
    expect([await signedOut(here), await signedOut(there)]).toEqual([true, false]);
    expect(await eventsOf(t.tenantA, 'platform.membership.removed')).toContainEqual(
      expect.objectContaining({
        entity_id: member.membershipId,
        actor_id: t.adminA.membershipId,
      }),
    );

    await runJob(t.tenantA, requestId);
    expect(await statusOf(t.adminA, requestId)).toMatchObject({ status: 'done' });
    expect(await personRow(t.tenantA, person)).toMatchObject({ given_name: null, user_id: null });
    expect(await answersOf(t.tenantA, application)).not.toEqual(ANSWERS);
  });

  it('ends what somebody who left the team still does in the portal, and keeps that they were staff (#1199)', async () => {
    const member = await addMember(t.tenantA, 'portal', 'applicant');
    await rowsOf(
      t.tenantA,
      "UPDATE app.membership SET status = 'removed', roles = '{applicant,reviewer}' WHERE id = $1 RETURNING 1",
      [member.membershipId],
    );
    const { person } = await addApplicant(t.tenantA, member.userId);
    const here = await signedIn(member.userId, t.tenantA);
    expect((await t.send(member, 'GET', '/portal/organisations')).statusCode).toBe(200);

    const requestId = await requested(person);
    expect(await signedOut(here)).toBe(true);
    expect((await t.send(member, 'GET', '/portal/organisations')).statusCode).toBe(403);
    expect(
      await rowsOf(t.tenantA, 'SELECT status, roles FROM app.membership WHERE id = $1', [
        member.membershipId,
      ]),
    ).toEqual([{ status: 'removed', roles: ['reviewer'] }]);
    await runJob(t.tenantA, requestId);
    expect(await statusOf(t.adminA, requestId)).toMatchObject({ status: 'done' });
  });

  it('erases somebody who left the team with a role the funder has deleted since', async () => {
    const member = await addMember(t.tenantA, 'portal', 'applicant');
    const key = 'custom_gone_since';
    await rowsOf(
      t.tenantA,
      `INSERT INTO app.tenant_role (tenant_id, key, name, permissions, created_by, updated_by)
       VALUES ($1, $2, 'Gone since', '{platform.search.use}', $3, $3) RETURNING 1`,
      [t.tenantA.id, key, member.membershipId],
    );
    await rowsOf(
      t.tenantA,
      "UPDATE app.membership SET status = 'removed', roles = ARRAY['applicant', $2] WHERE id = $1 RETURNING 1",
      [member.membershipId, key],
    );
    await rowsOf(t.tenantA, 'DELETE FROM app.tenant_role WHERE key = $1 RETURNING 1', [key]);
    const { person } = await addApplicant(t.tenantA, member.userId);

    const requestId = await requested(person);
    expect((await t.send(member, 'GET', '/portal/organisations')).statusCode).toBe(403);
    await runJob(t.tenantA, requestId);
    expect(await statusOf(t.adminA, requestId)).toMatchObject({ status: 'done' });
  });

  it('fails a person let back in after the request, without erasing, and erases them when asked again', async () => {
    const member = await addMember(t.tenantA, 'portal', 'applicant');
    const { person, application } = await addApplicant(t.tenantA, member.userId);
    const requestId = await requested(person);
    await rowsOf(
      t.tenantA,
      "UPDATE app.membership SET status = 'active' WHERE id = $1 RETURNING 1",
      [member.membershipId],
    );
    await runJob(t.tenantA, requestId);

    expect(await statusOf(t.adminA, requestId)).toMatchObject({
      status: 'failed',
      failureCode: 'precondition_failed',
    });
    expect(await personRow(t.tenantA, person)).toMatchObject({ given_name: 'Ada' });
    expect(await answersOf(t.tenantA, application)).toEqual(ANSWERS);
    expect(await eventsOf(t.tenantA, 'platform.erasure.failed')).toContainEqual(
      expect.objectContaining({ entity_id: requestId, subject_party_id: person }),
    );
    expect(await ledger(t.tenantA, person)).toEqual([]);

    const again = await requested(person);
    await runJob(t.tenantA, again);
    expect(await statusOf(t.adminA, again)).toMatchObject({ status: 'done' });
  });

  it.each([
    ['removed', "status = 'removed'"],
    ['demoted to a role without the permission', "roles = ARRAY['reviewer']"],
  ])('fails a request whose requester was %s, without erasing', async (_, change) => {
    const requester = await addMember(t.tenantA, 'console', 'tenant_admin');
    const { person, application, file } = await addApplicant(t.tenantA);
    const requestId = await requested(person, requester);
    await rowsOf(t.tenantA, `UPDATE app.membership SET ${change} WHERE id = $1 RETURNING 1`, [
      requester.membershipId,
    ]);
    await runJob(t.tenantA, requestId);

    expect(await statusOf(t.adminA, requestId)).toMatchObject({
      status: 'failed',
      failureCode: 'precondition_failed',
    });
    expect(await personRow(t.tenantA, person)).toMatchObject({ given_name: 'Ada' });
    expect(await answersOf(t.tenantA, application)).toEqual(ANSWERS);
    expect(await fileOf(file)).toMatchObject({ erased: false });
    expect(await ledger(t.tenantA, person)).toEqual([]);
    expect(await eventsOf(t.tenantA, 'platform.erasure.failed')).toContainEqual(
      expect.objectContaining({ entity_id: requestId, subject_party_id: person }),
    );
    expect(await eventsOf(t.tenantA, 'platform.erasure.completed')).not.toContainEqual(
      expect.objectContaining({ entity_id: requestId }),
    );
  });
});

describe('across tenants', () => {
  it('lets no one read another tenant’s request, and a member without the permission reads none', async () => {
    const { person } = await addApplicant(t.tenantA);
    const requestId = await requested(person);

    expect((await t.send(adminB, 'GET', `${path}/${requestId}`)).statusCode).toBe(404);
    expect((await t.send(t.managerA, 'GET', `${path}/${requestId}`)).statusCode).toBe(403);
    expect((await t.send(t.adminA, 'GET', `${path}/${randomUUID()}`)).statusCode).toBe(404);
  });

  it('lets another tenant’s administrator neither erase nor find a person', async () => {
    const { person } = await addApplicant(t.tenantA);
    const response = await ask(adminB, person);

    expect(response.statusCode).toBe(404);
    expect(await personRow(t.tenantA, person)).toMatchObject({ given_name: 'Ada' });
  });

  it('changes nothing in tenant B when the contributions run in B for A’s person', async () => {
    const { person } = await addApplicant(t.tenantA);
    const subjects = [
      { partyId: person, givenName: null, familyName: null, email: null, accountId: null },
    ];
    const inB = <T>(work: (trx: Parameters<typeof partyErasure.erase>[0]) => Promise<T>) =>
      withTenant(worker, trustedTenantId(t.tenantB.id), work);

    await expect(inB((trx) => partyErasure.erase(trx, subjects))).rejects.toThrow(
      'Erasure needs a running erasure request for the party.',
    );
    expect(await inB((trx) => grantsErasure.erase(trx, subjects))).toEqual({
      'grants.application': 0,
      'app.file': 0,
      'grants.submitted_answers': 0,
      'grants.fellowship_review': 0,
      'grants.agreement_signature': 0,
      'grants.rating_by_hand': 0,
      'grants.decision_feedback': 0,
      'grants.feedback_correction': 0,
      'grants.reference_answer': 0,
      'grants.reference': 0,
      'grants.named_referee': 0,
      'grants.monitoring_response': 0,
      'grants.progress_report': 0,
      'grants.reminder_email': 0,
    });
    expect(await personRow(t.tenantA, person)).toMatchObject({ given_name: 'Ada' });
    expect(await personRow(t.tenantB, applicantB.person)).toMatchObject({ given_name: 'Ada' });
    expect(await answersOf(t.tenantB, applicantB.application)).toEqual(ANSWERS);
  });
});

describe('nothing erases without a request', () => {
  it('has the routes that ask and read, and a job no schedule sends', () => {
    const { routes } = composeModules({
      publicTenants: {
        tenant: () => Promise.resolve(undefined),
        logo: () => Promise.resolve(undefined),
        portalCss: () => Promise.resolve(undefined),
        rounds: () => Promise.resolve([]),
        roundChecks: () => Promise.resolve([]),
        embedOrigins: () => Promise.resolve([]),
      },
    });
    const erasure = routes.filter(({ contract }) => contract.path.includes('erasure'));
    expect(erasure.map(({ contract }) => `${contract.method} ${contract.path}`)).toEqual([
      // What stands in the way, read before anyone confirms.
      'GET /console/people/:personId/erasure-preview',
      'POST /console/erasure-requests',
      'GET /console/erasure-requests/:requestId',
      // What it would keep, read before anyone starts it.
      'GET /console/rights-requests/:requestId/erasure-preview',
      // A rights request starts the same erasure, as a named member after step-up.
      'POST /console/rights-requests/:requestId/erasure',
      'GET /console/rights-requests/:requestId/erasure',
    ]);
    const jobs = workerModuleJobs({
      sender: { send: () => Promise.resolve({ sent: true }) },
      portalOrigin: 'https://portal.example.org',
    });
    expect(jobs.map(({ queue }) => queue.name).filter((name) => name.includes('erasure'))).toEqual([
      'platform.erasure',
    ]);
    expect(
      schedules.map(({ queue }) => queue.name).filter((name) => name.includes('erasure')),
    ).toEqual([]);
    expect(schedules.map(({ data }) => JSON.stringify(data)).join()).not.toContain('erasure');
  });
});

describe('what a warehouse is sent after an erasure', () => {
  // Words nobody else in the test database has, so finding one means it is theirs.
  const WORDS = {
    given: 'Zephyrine',
    family: 'Quillfeather',
    email: 'zephyrine.quillfeather@example.org',
    phone: '07700900456',
    story: 'Grew up beside Thornmere quarry',
    needs: 'Uses a Thornmere hearing loop',
    interest: 'Owns the Thornmere bakery',
    address: '9 Thornmere Row',
  } as const;
  const calendar = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };

  /** Every row of every module's tables, read as a feed reads them: as the warehouse reader. */
  const feedRows = (tenant: TestTenant) =>
    withTenant(worker, trustedTenantId(tenant.id), (trx) =>
      asWarehouseReader(trx, async (reader) => {
        const rows: Record<string, readonly object[]> = {};
        for (const contribution of composedFor({}).warehouse) {
          for (const [table, read] of Object.entries(contribution.tables)) {
            rows[`${contribution.module}.${table}`] = await read(reader, calendar);
          }
        }
        return rows;
      }),
    );
  /** The two tables of personal details, which a funder chooses to send and the worker reads. */
  const personalRows = (tenant: TestTenant) =>
    withTenant(worker, trustedTenantId(tenant.id), async (trx) => ({
      person_details: await partyPersonalData.person_details(trx as never),
      organisation_address: await partyPersonalData.organisation_address(trx as never),
    }));
  const holding = (rows: Record<string, readonly object[]>, word: string): string[] =>
    Object.entries(rows)
      .filter(([, found]) => JSON.stringify(found).includes(word))
      .map(([table]) => table);

  it('holds none of their name, email, phone or words in any table, and lists them in neither personal table', async () => {
    const { person, application } = await addApplicant(t.tenantA);
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query(
        `UPDATE party.person SET given_name = $2, family_name = $3, email = $4, phone = $5 WHERE id = $1`,
        [person, WORDS.given, WORDS.family, WORDS.email, WORDS.phone],
      );
      await client.query('UPDATE grants.application SET answers = $2 WHERE id = $1', [
        application,
        JSON.stringify({ f_name: 'Hall roof', f_story: WORDS.story, f_health: WORDS.needs }),
      ]);
      const parts = await addGovernanceParts(client, t.tenantA);
      await insertRow(client, 'governance.board_member', seatRow(t.tenantA, parts, person));
      await insertRow(
        client,
        'governance.declared_interest',
        interestRow(t.tenantA, parts.member, person, {
          nature: WORDS.interest,
          summary: WORDS.interest,
        }),
      );
      await insertRow(
        client,
        'governance.meeting_attendance',
        attendanceRow(t.tenantA, parts, person),
      );
      await insertRow(client, 'fundraising.gift', giftRow(t.tenantA, parts.member, person));
      await insertRow(
        client,
        'fundraising.ask',
        askRow(t.tenantA, parts.member, person, {
          name: `A gift from ${WORDS.given} ${WORDS.family}`,
        }),
      );
      await insertRow(
        client,
        'fundraising.declaration',
        declarationRow(t.tenantA, parts.member, person, {
          first_name: WORDS.given,
          last_name: WORDS.family,
          address: WORDS.address,
        }),
      );
    });

    // Before: the personal table lists them, and the tables of facts already hold none of their words.
    const personalBefore = await personalRows(t.tenantA);
    expect(JSON.stringify(personalBefore.person_details)).toContain(WORDS.email);
    const before = await feedRows(t.tenantA);
    expect(Object.keys(before).length).toBeGreaterThan(100);
    expect(holding(before, person).length).toBeGreaterThan(3);
    for (const word of Object.values(WORDS)) expect(holding(before, word), word).toEqual([]);

    const requestId = await requested(person);
    await runJob(t.tenantA, requestId);
    expect((await statusOf(t.adminA, requestId)).status).toBe('done');

    const after = await feedRows(t.tenantA);
    for (const word of Object.values(WORDS)) expect(holding(after, word), word).toEqual([]);
    const personal = JSON.stringify(await personalRows(t.tenantA));
    expect(personal).not.toContain(person);
    for (const word of Object.values(WORDS)) expect(personal, word).not.toContain(word);
    // Their rows stay, under an id that now says nothing: the list of people marks them erased.
    expect(after['party.person']).toContainEqual(
      expect.objectContaining({ id: person, status: 'erased' }),
    );
  });
});
