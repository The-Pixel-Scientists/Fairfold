// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy routes through the whole API against the test database, as
// app_api: sessions, the policy, the module switch, row-level security,
// replays and the audit log, for two tenants, with the server clock fixed.
// The handlers' own rules are tested with the module.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, createTestTenant, insertRow } from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { expectChecksItsCopy } from '../../test/opened-at.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { expectLooksMissing, smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { privacyCompositionAt } from './privacy.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

/** A Wednesday: a request received on Tuesday 10 November is due on Thursday 10 December. */
const NOW = new Date('2026-11-18T12:00:00Z');

const { database: settings } = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41132',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(settings, logger);
const auth = testAuth();
const jobs = await database.startJobs(() => undefined);
const api = await buildApp({
  logger,
  checkDatabase: () => database.check(),
  inTenant: database.inTenant,
  auth: auth.module,
  ...composeModules({ publicTenants: database.publicTenants, jobs }, [
    privacyCompositionAt(() => NOW),
  ]),
});

type Tenant = Awaited<ReturnType<typeof createTestTenant>>;

let tenantA: Tenant;
let tenantB: Tenant;
let tenantOff: Tenant;
let adminA: Member;
let managerA: Member;
let leadA: Member;
let adminB: Member;
let adminOff: Member;

beforeAll(async () => {
  [tenantA, tenantB, tenantOff] = await Promise.all([
    createTestTenant(),
    createTestTenant(),
    createTestTenant(),
  ]);
  adminA = await addMember(tenantA, 'console', 'tenant_admin');
  managerA = await addMember(tenantA, 'console', 'programme_manager');
  leadA = await addMember(tenantA, 'console', 'data_protection_lead');
  adminB = await addMember(tenantB, 'console', 'tenant_admin');
  adminOff = await addMember(tenantOff, 'console', 'tenant_admin');
  await switchModule(tenantA, 'privacy');
  await switchModule(tenantB, 'privacy');
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

type Method = 'GET' | 'POST' | 'PUT';

/** A request as `member`, with an idempotency key on a POST and a recent sign-in when asked. */
const send = (
  member: Member,
  method: Method,
  url: string,
  payload?: unknown,
  {
    key = randomUUID(),
    recent = false,
    openedAt,
  }: { key?: string; recent?: boolean; openedAt?: string | undefined } = {},
) =>
  api.inject({
    method,
    url: `/api${url}`,
    headers: {
      ...(method === 'POST' ? { 'idempotency-key': key } : {}),
      ...(openedAt === undefined ? {} : { 'opened-at': openedAt }),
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

const person = (tenant: Tenant) =>
  asMigratorIn(tenant.id, (client) => addPerson(client, tenant, {}));
const audited = (tenant: Tenant, action: string, entityId: string) =>
  rowsOf<{ subject_party_id: string | null }>(
    tenant,
    'SELECT subject_party_id FROM app.audit_event WHERE action = $1 AND entity_id = $2',
    [action, entityId],
  );

const requestBody = (personId: string, change: Record<string, unknown> = {}) => ({
  personId,
  receivedAt: '2026-11-10T10:00:00.000Z',
  kind: 'access',
  channel: 'email',
  summary: 'Synthetic request for a copy of the data held',
  identityCheck: 'verified',
  ...change,
});

/** A breach's details, as a change sends them, and as it is first recorded. */
const update = {
  discoveredAt: '2026-11-17T09:00:00.000Z',
  description: 'Synthetic email sent to the wrong list',
  dataCategories: ['contact'],
  approximateSubjects: 12,
  approximateRecords: null,
  likelyConsequences: 'Synthetic consequence',
  measuresTaken: 'Synthetic measure',
};
const breach = { becameAwareAt: '2026-11-17T12:00:00.000Z', ...update };

interface Created {
  id: string;
}

describe('who may reach the privacy routes', () => {
  it('refuses a member without the permission, for each group of routes', async () => {
    for (const [method, url, body] of [
      ['GET', '/console/rights-requests'],
      ['POST', '/console/rights-requests', requestBody(randomUUID())],
      ['GET', '/console/breaches'],
      ['GET', '/console/dpias'],
      ['GET', '/console/records-of-processing'],
      ['GET', '/console/processors'],
      ['POST', `/console/rights-requests/${randomUUID()}/erasure`, { confirm: true }],
      ['POST', `/console/rights-requests/${randomUUID()}/export`],
      ['GET', `/console/rights-requests/${randomUUID()}/export`],
      ['GET', `/console/people/${randomUUID()}/consent-history`],
    ] as const) {
      const refused = await send(managerA, method, url, body, { recent: true });
      expect(refused.statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it('lets the data protection lead answer a request and record a breach, from start to finish', async () => {
    const familyName = `Ferndale${randomUUID().slice(0, 8)}`;
    const subject = await asMigratorIn(tenantA.id, (client) =>
      addPerson(client, tenantA, { family_name: familyName }),
    );
    const found = await answer<{ groups: { results: { id: string }[] }[] }>(
      send(leadA, 'POST', '/console/search', { term: familyName }),
    );
    expect(found.groups.flatMap(({ results }) => results.map(({ id }) => id))).toEqual([subject]);

    const access = await answer<Created>(
      send(leadA, 'POST', '/console/rights-requests', requestBody(subject)),
      201,
    );
    const rights = `/console/rights-requests/${access.id}`;
    // What staff wrote of a request can be put right, and the event never says what it was (#1124).
    const { kind, channel, identityCheck } = requestBody(subject);
    const summary = 'Synthetic request for the emails held';
    expect(
      await answer(send(leadA, 'PUT', rights, { kind, channel, identityCheck, summary })),
    ).toMatchObject({ summary });
    await answer(send(leadA, 'POST', `${rights}/export`, undefined, { recent: true }), 202);
    await answer(send(leadA, 'GET', `${rights}/export`));
    await answer(send(leadA, 'GET', `/console/people/${subject}/consent-history`));

    const erasure = await answer<Created>(
      send(leadA, 'POST', '/console/rights-requests', requestBody(subject, { kind: 'erasure' })),
      201,
    );
    const erase = `/console/rights-requests/${erasure.id}/erasure`;
    // Confirming it is them is still asked for.
    expect((await send(leadA, 'POST', erase, { confirm: true })).statusCode).toBe(403);
    await answer(send(leadA, 'POST', erase, { confirm: true }, { recent: true }), 202);

    const recorded = await answer<Created>(send(leadA, 'POST', '/console/breaches', breach), 201);
    await answer(send(leadA, 'PUT', `/console/breaches/${recorded.id}`, update));
  });

  it('names the colleagues a task can go to, with no address, applicant or suspended member', async () => {
    const applicant = await addMember(tenantA, 'portal', 'applicant');
    const suspended = await addMember(tenantA, 'console', 'analyst');
    await asMigratorIn(tenantA.id, async (client) => {
      await client.query("UPDATE app.membership SET status = 'suspended' WHERE id = $1", [
        suspended.membershipId,
      ]);
      await addPerson(client, tenantA, {
        user_id: managerA.userId,
        given_name: 'Synthetic',
        family_name: 'Colleague',
      });
    });
    const { colleagues } = await answer<{ colleagues: { id: string; name: string | null }[] }>(
      send(leadA, 'GET', '/console/rights-request-colleagues'),
    );
    expect(colleagues[0]).toEqual({ id: managerA.membershipId, name: 'Synthetic Colleague' });
    const ids = colleagues.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining([adminA.membershipId, leadA.membershipId]));
    expect(ids).not.toContain(applicant.membershipId);
    expect(ids).not.toContain(suspended.membershipId);
    expect(ids).not.toContain(adminB.membershipId);
    expect((await send(managerA, 'GET', '/console/rights-request-colleagues')).statusCode).toBe(
      403,
    );
  });

  it('keeps the data protection lead out of holds, impact assessments, processing records and settings', async () => {
    for (const url of [
      '/console/legal-holds',
      '/console/dpias',
      '/console/records-of-processing',
      '/console/audit-events',
    ]) {
      expect((await send(leadA, 'GET', url)).statusCode, url).toBe(403);
    }
  });

  it('answers 404 for a tenant with the tool off, and 401 with no session', async () => {
    expect((await send(adminOff, 'GET', '/console/rights-requests')).statusCode).toBe(404);
    expect((await send(adminOff, 'GET', '/console/breaches')).statusCode).toBe(404);
    const signedOut = await api.inject({ method: 'GET', url: '/api/console/dpias' });
    expect(signedOut.statusCode).toBe(401);
  });

  it('answers 404 to the export and consent history routes for a tenant with the tool off', async () => {
    const id = randomUUID();
    for (const [method, url] of [
      ['POST', `/console/rights-requests/${id}/export`],
      ['GET', `/console/rights-requests/${id}/export`],
      ['GET', `/console/people/${id}/consent-history`],
    ] as const) {
      expect((await send(adminOff, method, url, undefined, { recent: true })).statusCode).toBe(404);
    }
  });
});

describe('rights requests', () => {
  it('moves a due date past the funder’s own days off, as past a weekend', async () => {
    const tenant = await createTestTenant();
    const admin = await addMember(tenant, 'console', 'tenant_admin');
    await switchModule(tenant, 'privacy');
    // Due on Thursday 10 December; with that day and Friday off, on Monday 14 December.
    await answer(
      send(admin, 'PUT', '/console/settings/days-off', { dates: ['2026-12-10', '2026-12-11'] }),
    );

    const created = await answer<Created & { clock: unknown }>(
      send(admin, 'POST', '/console/rights-requests', requestBody(await person(tenant))),
      201,
    );
    expect(created.clock).toEqual({ state: 'running', dueOn: '2026-12-14' });
  });

  it('logs a request once for a repeated key, with the due date from the fixed clock, audited for the person', async () => {
    const subject = await person(tenantA);
    const key = randomUUID();

    const first = await answer<Created & { clock: unknown }>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject), { key }),
      201,
    );
    const again = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject), { key }),
      201,
    );

    expect(first.clock).toEqual({ state: 'running', dueOn: '2026-12-10' });
    expect(again.id).toBe(first.id);
    expect(await audited(tenantA, 'privacy.rights_request.created', first.id)).toEqual([
      { subject_party_id: subject },
    ]);
  });

  it('refuses a received time after the fixed clock, and an unknown key in the body', async () => {
    const subject = await person(tenantA);
    const future = await send(
      adminA,
      'POST',
      '/console/rights-requests',
      requestBody(subject, { receivedAt: '2026-11-19T10:00:00.000Z' }),
    );
    const extra = await send(
      adminA,
      'POST',
      '/console/rights-requests',
      requestBody(subject, { tenantId: tenantB.id }),
    );

    expect(future.statusCode).toBe(400);
    expect(extra.statusCode).toBe(400);
  });

  it('pauses the clock once for a repeated key, and audits the read of a request', async () => {
    const subject = await person(tenantA);
    const { id } = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject)),
      201,
    );
    const key = randomUUID();
    const pause = { on: '2026-11-18', reason: 'clarification' };

    const paused = await answer<{ clock: unknown }>(
      send(adminA, 'POST', `/console/rights-requests/${id}/pause`, pause, { key }),
      200,
    );
    await answer(send(adminA, 'POST', `/console/rights-requests/${id}/pause`, pause, { key }));
    await answer(send(adminA, 'GET', `/console/rights-requests/${id}`));

    expect(paused.clock).toEqual({ state: 'paused', dueOn: null });
    expect(await audited(tenantA, 'privacy.rights_request.paused', id)).toHaveLength(1);
    expect(await audited(tenantA, 'privacy.rights_request.viewed', id)).toEqual([
      { subject_party_id: subject },
    ]);
  });

  it('refuses a change to a task from a copy that is out of date, and keeps what it was called', async () => {
    const subject = await person(tenantA);
    const { id } = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject)),
      201,
    );
    const tasks = `/console/rights-requests/${id}/tasks`;
    const task = { title: 'First', assigneeMembershipId: null, moduleId: null, dueOn: null };
    const made = await answer<Created>(send(adminA, 'POST', tasks, task), 201);
    await expectChecksItsCopy<{ tasks: { updatedAt: string }[] }>({
      read: () => answer(send(adminA, 'GET', tasks)),
      at: (read) => read.tasks[0]?.updatedAt,
      save: (openedAt, turn) =>
        send(
          adminA,
          'PUT',
          `${tasks}/${made.id}`,
          { ...task, title: `Title ${String(turn)}` },
          { openedAt },
        ),
    });
    expect(
      await rowsOf(
        tenantA,
        'SELECT value, subject_party_id FROM app.earlier_value WHERE entity_id = $1 ORDER BY value',
        [made.id],
      ),
    ).toEqual([
      { value: 'First', subject_party_id: subject },
      { value: 'Title 1', subject_party_id: subject },
    ]);
  });

  it('keeps a request, its tasks and its list out of other tenants', async () => {
    const subject = await person(tenantA);
    const { id } = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject)),
      201,
    );
    const task = {
      title: 'Check grants records',
      assigneeMembershipId: null,
      moduleId: null,
      dueOn: null,
    };

    const made = await answer<Created>(
      send(adminA, 'POST', `/console/rights-requests/${id}/tasks`, task),
      201,
    );
    await answer(
      send(adminA, 'POST', `/console/rights-requests/${id}/tasks/${made.id}/completion`),
      200,
    );

    expectLooksMissing(
      await send(adminB, 'GET', `/console/rights-requests/${id}`),
      await send(adminB, 'GET', `/console/rights-requests/${randomUUID()}`),
    );
    expect((await send(adminB, 'GET', `/console/rights-requests/${id}/tasks`)).statusCode).toBe(
      404,
    );
    expect(
      (await send(adminB, 'POST', `/console/rights-requests/${id}/tasks`, task)).statusCode,
    ).toBe(404);
    const theirs = await answer<{ requests: Created[] }>(
      send(adminB, 'GET', '/console/rights-requests'),
    );
    expect(theirs.requests.map((r) => r.id)).not.toContain(id);
    expect(await audited(tenantA, 'privacy.request_task.completed', made.id)).toEqual([
      { subject_party_id: subject },
    ]);
  });
});

describe('erasure from a request', () => {
  const start = (member: Member, id: string, options?: Parameters<typeof send>[4]) =>
    send(member, 'POST', `/console/rights-requests/${id}/erasure`, { confirm: true }, options);

  it('asks for a recent sign-in, and starts the platform erasure once for a repeated key', async () => {
    const subject = await person(tenantA);
    const { id } = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject, { kind: 'erasure' })),
      201,
    );
    const key = randomUUID();

    expect((await start(adminA, id)).statusCode).toBe(403);
    const first = await answer<{ requestId: string }>(
      start(adminA, id, { key, recent: true }),
      202,
    );
    const again = await answer<{ requestId: string }>(
      start(adminA, id, { key, recent: true }),
      202,
    );

    expect(again.requestId).toBe(first.requestId);
    expect(
      await rowsOf(tenantA, "SELECT 1 FROM app.job_request WHERE filters ->> 'partyId' = $1", [
        subject,
      ]),
    ).toHaveLength(1);
    expect(await audited(tenantA, 'privacy.rights_request.erasure_started', id)).toEqual([
      { subject_party_id: subject },
    ]);
    const status = await answer<{ id: string; status: string }>(
      send(adminA, 'GET', `/console/rights-requests/${id}/erasure`),
    );
    expect(status).toMatchObject({ id: first.requestId, status: 'queued' });
    const shown = await answer<{ erasureRequestId: string }>(
      send(adminA, 'GET', `/console/rights-requests/${id}`),
    );
    expect(shown.erasureRequestId).toBe(first.requestId);
  });

  it('refuses an identity that is not checked, and a request that is not for erasure', async () => {
    const subject = await person(tenantA);
    const unchecked = await answer<Created>(
      send(
        adminA,
        'POST',
        '/console/rights-requests',
        requestBody(subject, { kind: 'erasure', identityCheck: 'requested' }),
      ),
      201,
    );
    const access = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject)),
      201,
    );

    expect((await start(adminA, unchecked.id, { recent: true })).statusCode).toBe(409);
    expect((await start(adminA, access.id, { recent: true })).statusCode).toBe(409);
    expect(
      await rowsOf(tenantA, "SELECT 1 FROM app.job_request WHERE filters ->> 'partyId' = $1", [
        subject,
      ]),
    ).toEqual([]);
  });

  it('answers another tenant’s request as it answers a missing one, and starts nothing', async () => {
    const subject = await person(tenantA);
    const { id } = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject, { kind: 'erasure' })),
      201,
    );

    expectLooksMissing(
      await start(adminB, id, { recent: true }),
      await start(adminB, randomUUID(), { recent: true }),
    );
    expect((await send(adminB, 'GET', `/console/rights-requests/${id}/erasure`)).statusCode).toBe(
      404,
    );
    expect(
      await rowsOf(tenantA, "SELECT 1 FROM app.job_request WHERE filters ->> 'partyId' = $1", [
        subject,
      ]),
    ).toEqual([]);
  });
});

describe('erasure from Settings, for a person with requests open (#1181)', () => {
  const preview = (member: Member, id: string) =>
    send(member, 'GET', `/console/people/${id}/erasure-preview`);

  it('shows the open requests first, and keeps the erasure on each and on no closed one', async () => {
    const subject = await person(tenantA);
    const log = (change: Record<string, unknown> = {}) =>
      answer<Created>(
        send(adminA, 'POST', '/console/rights-requests', requestBody(subject, change)),
        201,
      );
    const asked = await log();
    const over = await log({ kind: 'complaint' });
    await answer(
      send(adminA, 'POST', `/console/rights-requests/${over.id}/closure`, {
        on: '2026-11-17',
        reason: 'withdrawn',
      }),
    );

    expect(await answer(preview(adminA, subject))).toEqual({
      onHold: false,
      kept: [expect.objectContaining({ basis: 'request_records' })],
      openRequests: [
        { id: asked.id, kind: 'access', receivedOn: '2026-11-10', dueOn: '2026-12-10' },
      ],
    });

    const { requestId } = await answer<{ requestId: string }>(
      send(
        adminA,
        'POST',
        '/console/erasure-requests',
        { partyId: subject, reason: 'tenant_instruction', confirm: true },
        { recent: true },
      ),
      202,
    );
    const shown = (id: string) =>
      answer<{ erasureRequestId: string | null }>(
        send(adminA, 'GET', `/console/rights-requests/${id}`),
      );
    expect((await shown(asked.id)).erasureRequestId).toBe(requestId);
    expect((await shown(over.id)).erasureRequestId).toBeNull();
    expect(await audited(tenantA, 'privacy.rights_request.erasure_started', asked.id)).toEqual([
      { subject_party_id: subject },
    ]);
  });

  it('is for whoever may erase, and answers another tenant’s person as a missing one', async () => {
    const subject = await person(tenantA);
    expect((await preview(managerA, subject)).statusCode).toBe(403);
    expectLooksMissing(await preview(adminB, subject), await preview(adminB, randomUUID()));
  });
});

describe('somebody who asks you to stop (#1178)', () => {
  const stops = (id: string) => `/console/people/${id}/contact-stops`;
  /** Somebody who agreed to hear about funding by email and by phone. */
  const agreed = async () => {
    const subject = await person(tenantA);
    await asMigratorIn(tenantA.id, async (client) => {
      for (const channel of ['email', 'phone']) {
        await insertRow(client, 'party.consent', {
          tenant_id: tenantA.id,
          person_id: subject,
          purpose: 'future_funding',
          channel,
          state: 'given',
          privacy_notice_version: '2026-11',
          source: 'portal',
          recorded_by: adminA.membershipId,
        });
      }
    });
    return subject;
  };
  const allowed = (id: string) =>
    rowsOf<{ channel: string }>(
      tenantA,
      `SELECT channel FROM party.current_consent
        WHERE person_id = $1 AND state = 'given' AND NOT suppressed ORDER BY channel`,
      [id],
    ).then((rows) => rows.map(({ channel }) => channel));
  const everything = {
    reason: 'staff_entry',
    purpose: null,
    channels: ['email', 'sms', 'phone', 'post'],
  };

  it('stops the one channel they named, then everything, once however often it is sent', async () => {
    const subject = await agreed();
    expect(await allowed(subject)).toEqual(['email', 'phone']);

    const first = await answer<{ stops: unknown[]; choices: { channel: string }[] }>(
      send(managerA, 'POST', stops(subject), {
        reason: 'staff_entry',
        purpose: 'future_funding',
        channels: ['phone'],
      }),
      201,
    );
    expect(first.stops).toEqual([
      expect.objectContaining({ channel: 'phone', reason: 'staff_entry' }),
    ]);
    expect(await allowed(subject)).toEqual(['email']);

    await answer(send(managerA, 'POST', stops(subject), everything), 201);
    const again = await answer<{ stops: unknown[] }>(
      send(managerA, 'POST', stops(subject), everything),
      201,
    );
    expect(again.stops).toHaveLength(5);
    expect(await allowed(subject)).toEqual([]);
    // The consent history says it ended, as it does when they unsubscribe.
    expect(
      await rowsOf(
        tenantA,
        `SELECT channel, source FROM party.consent
          WHERE person_id = $1 AND state = 'withdrawn' ORDER BY channel`,
        [subject],
      ),
    ).toEqual([
      { channel: 'email', source: 'staff' },
      { channel: 'phone', source: 'staff' },
    ]);
    expect(
      await rowsOf(
        tenantA,
        `SELECT 1 FROM app.audit_event
          WHERE action = 'party.suppression.added' AND subject_party_id = $1`,
        [subject],
      ),
    ).toHaveLength(5);
  });

  it('refuses a Preference Service request for one purpose, no channel, and a member who may not', async () => {
    const subject = await agreed();
    for (const change of [{ reason: 'fps_request', purpose: 'future_funding' }, { channels: [] }]) {
      expect(
        (await send(managerA, 'POST', stops(subject), { ...everything, ...change })).statusCode,
      ).toBe(400);
    }
    const reviewer = await addMember(tenantA, 'console', 'reviewer');
    expect((await send(reviewer, 'POST', stops(subject), everything)).statusCode).toBe(403);
    const managerB = await addMember(tenantB, 'console', 'programme_manager');
    expectLooksMissing(
      await send(managerB, 'POST', stops(subject), everything),
      await send(managerB, 'POST', stops(randomUUID()), everything),
    );
    expect(await allowed(subject)).toEqual(['email', 'phone']);
  });

  it('stops all marketing when an objection to it is closed as completed, and not before that is said', async () => {
    const subject = await agreed();
    const { id } = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject, { kind: 'objection' })),
      201,
    );
    const close = (change: Record<string, unknown> = {}) =>
      send(adminA, 'POST', `/console/rights-requests/${id}/closure`, {
        on: '2026-11-17',
        reason: 'completed',
        ...change,
      });

    const refused = await close();
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ errors: [{ field: 'body.stopMarketing' }] });
    expect(await allowed(subject)).toEqual(['email', 'phone']);

    await answer(close({ stopMarketing: true }));
    expect(await allowed(subject)).toEqual([]);
  });
});

describe('export from a request', () => {
  const start = (member: Member, id: string, options?: Parameters<typeof send>[4]) =>
    send(member, 'POST', `/console/rights-requests/${id}/export`, undefined, options);
  const exportsOf = (tenant: Tenant, subject: string) =>
    rowsOf<{ id: string; requested_by: string; permission: string; output_sensitivity: string }>(
      tenant,
      `SELECT id, requested_by, permission, output_sensitivity FROM app.job_request
        WHERE kind = 'subject_access' AND filters ->> 'partyId' = $1`,
      [subject],
    );
  const logged = async (change: Record<string, unknown> = {}) => {
    const subject = await person(tenantA);
    const { id } = await answer<Created>(
      send(adminA, 'POST', '/console/rights-requests', requestBody(subject, change)),
      201,
    );
    return { subject, id };
  };

  it('asks for a recent sign-in, and starts one export for a repeated key, as the member who asked', async () => {
    const { subject, id } = await logged();
    const key = randomUUID();

    expect((await start(adminA, id)).statusCode).toBe(403);
    const first = await answer<{ requestId: string }>(
      start(adminA, id, { key, recent: true }),
      202,
    );
    const again = await answer<{ requestId: string }>(
      start(adminA, id, { key, recent: true }),
      202,
    );

    expect(again.requestId).toBe(first.requestId);
    expect(await exportsOf(tenantA, subject)).toEqual([
      {
        id: first.requestId,
        requested_by: adminA.membershipId,
        permission: 'privacy.requests.export',
        output_sensitivity: 'special_category',
      },
    ]);
    expect(await audited(tenantA, 'privacy.rights_request.export_started', id)).toEqual([
      { subject_party_id: subject },
    ]);
    expect(
      (await events(tenantA, 'platform.subject_access.requested')).filter(
        (e) => e.entity_id === first.requestId,
      ),
    ).toHaveLength(1);
    const shown = await answer<{ exportRequestId: string }>(
      send(adminA, 'GET', `/console/rights-requests/${id}`),
    );
    expect(shown.exportRequestId).toBe(first.requestId);
  });

  it('reads the status, audits each read for the person, and shows a failure as its code', async () => {
    const { subject, id } = await logged({ kind: 'portability' });
    const { requestId } = await answer<{ requestId: string }>(
      start(adminA, id, { recent: true }),
      202,
    );
    const url = `/console/rights-requests/${id}/export`;

    expect(await answer(send(adminA, 'GET', url))).toMatchObject({
      id: requestId,
      status: 'queued',
    });
    await rowsOf(
      tenantA,
      "UPDATE app.job_request SET status = 'running' WHERE id = $1 RETURNING id",
      [requestId],
    );
    await rowsOf(
      tenantA,
      "UPDATE app.job_request SET status = 'failed', failure_code = 'internal' WHERE id = $1 RETURNING id",
      [requestId],
    );

    expect(await answer(send(adminA, 'GET', url))).toEqual({
      id: requestId,
      requestedAt: expect.any(String) as string,
      status: 'failed',
      failureCode: 'internal',
    });
    expect(await audited(tenantA, 'privacy.rights_request.export_viewed', id)).toEqual([
      { subject_party_id: subject },
      { subject_party_id: subject },
    ]);
  });

  it('refuses a request that is not for access or portability, one with no identity check, and a second start while one runs', async () => {
    const erasure = await logged({ kind: 'erasure' });
    const unchecked = await logged({ identityCheck: 'requested' });
    const running = await logged();
    await answer(start(adminA, running.id, { recent: true }), 202);

    expect((await start(adminA, erasure.id, { recent: true })).statusCode).toBe(409);
    expect((await start(adminA, unchecked.id, { recent: true })).statusCode).toBe(409);
    expect((await start(adminA, running.id, { recent: true })).statusCode).toBe(409);
    expect(await exportsOf(tenantA, erasure.subject)).toEqual([]);
    expect(await exportsOf(tenantA, unchecked.subject)).toEqual([]);
    expect(await exportsOf(tenantA, running.subject)).toHaveLength(1);
  });

  it('answers another tenant’s request and export as it answers a missing one, and starts nothing', async () => {
    const started = await logged();
    await answer(start(adminA, started.id, { recent: true }), 202);
    const other = await logged();

    expectLooksMissing(
      await start(adminB, other.id, { recent: true }),
      await start(adminB, randomUUID(), { recent: true }),
    );
    expectLooksMissing(
      await send(adminB, 'GET', `/console/rights-requests/${started.id}/export`),
      await send(adminB, 'GET', `/console/rights-requests/${randomUUID()}/export`),
    );
    expect(await exportsOf(tenantA, other.subject)).toEqual([]);
    expect(await exportsOf(tenantB, started.subject)).toEqual([]);
  });
});

describe('a person’s consent history', () => {
  const read = (member: Member, personId: string) =>
    send(member, 'GET', `/console/people/${personId}/consent-history`);

  it('lists every choice oldest first and audits the read for the person', async () => {
    const subject = await person(tenantA);
    for (const [state, recordedAt] of [
      ['withdrawn', '2026-11-01T09:00:00Z'],
      ['given', '2026-10-01T09:00:00Z'],
    ] as const) {
      await asMigratorIn(tenantA.id, (client) =>
        insertRow(client, 'party.consent', {
          tenant_id: tenantA.id,
          person_id: subject,
          purpose: 'future_funding',
          channel: 'email',
          state,
          privacy_notice_version: '2026-10.1',
          source: 'portal',
          recorded_by: adminA.membershipId,
          recorded_at: recordedAt,
        }),
      );
    }

    const history = await answer<{ entries: { state: string; recordedAt: string }[] }>(
      read(adminA, subject),
    );

    expect(history.entries.map((e) => e.state)).toEqual(['given', 'withdrawn']);
    expect(history.entries[0]?.recordedAt).toBe('2026-10-01T09:00:00.000Z');
    expect(await audited(tenantA, 'privacy.consent_history.viewed', subject)).toEqual([
      { subject_party_id: subject },
    ]);
  });

  it('answers a person who is not in the tenant as it answers a missing one, and audits nothing', async () => {
    const theirs = await person(tenantA);

    expectLooksMissing(await read(adminB, theirs), await read(adminB, randomUUID()));
    expect(await audited(tenantB, 'privacy.consent_history.viewed', theirs)).toEqual([]);
  });
});

describe('breaches', () => {
  it('records a breach once for a repeated key, with its 72-hour clock from the fixed clock', async () => {
    const key = randomUUID();

    const first = await answer<Created & { clock: unknown }>(
      send(adminA, 'POST', '/console/breaches', breach, { key }),
      201,
    );
    const again = await answer<Created>(
      send(adminA, 'POST', '/console/breaches', breach, { key }),
      201,
    );

    expect(again.id).toBe(first.id);
    expect(first.clock).toEqual({
      deadline: '2026-11-20T12:00:00.000Z',
      hoursRemaining: 48,
      late: false,
    });
    expect(
      (await events(tenantA, 'privacy.breach.recorded')).filter((e) => e.entity_id === first.id),
    ).toHaveLength(1);
  });

  it('keeps a breach out of other tenants', async () => {
    const { id } = await answer<Created>(send(adminA, 'POST', '/console/breaches', breach), 201);

    expectLooksMissing(
      await send(adminB, 'GET', `/console/breaches/${id}`),
      await send(adminB, 'GET', `/console/breaches/${randomUUID()}`),
    );
    expect((await send(adminB, 'PUT', `/console/breaches/${id}`, update)).statusCode).toBe(404);
    const theirs = await answer<{ breaches: Created[] }>(send(adminB, 'GET', '/console/breaches'));
    expect(theirs.breaches.map((b) => b.id)).not.toContain(id);
  });
});

describe('impact assessments and the register of processing', () => {
  it('records an impact assessment once for a repeated key, and keeps it out of other tenants', async () => {
    const dpia = {
      title: 'Synthetic assessment',
      processingActivityIds: [],
      screening: { q_scale: 'yes' },
      risks: [],
      dpoAdvice: 'Synthetic advice',
    };
    const key = randomUUID();

    const first = await answer<Created>(send(adminA, 'POST', '/console/dpias', dpia, { key }), 201);
    const again = await answer<Created>(send(adminA, 'POST', '/console/dpias', dpia, { key }), 201);

    expect(again.id).toBe(first.id);
    expect(
      (await events(tenantA, 'privacy.dpia.created')).filter((e) => e.entity_id === first.id),
    ).toHaveLength(1);
    expect((await send(adminB, 'GET', `/console/dpias/${first.id}`)).statusCode).toBe(404);
  });

  it('records an activity and a processor once for a repeated key, and keeps both out of other tenants', async () => {
    const activity = {
      name: 'Synthetic grant administration',
      purpose: 'Synthetic purpose of the processing',
      legalBasis: 'public_task',
      specialCategoryCondition: null,
      dataCategories: ['identity', 'contact'],
      subjectCategories: ['applicants'],
      recipients: 'Synthetic panel',
      processorIds: [],
      transfersAbroad: '',
      retention: 'Six years after the grant ends',
      securityMeasures: 'Synthetic measures',
    };
    const processor = {
      name: 'Synthetic hosting provider',
      service: 'Synthetic hosting',
      countryCode: 'GB',
      contractSignedOn: '2026-01-31',
      transferSafeguard: null,
    };
    const keys = [randomUUID(), randomUUID()] as const;

    const made = await answer<Created>(
      send(adminA, 'POST', '/console/processing-activities', activity, { key: keys[0] }),
      201,
    );
    const madeAgain = await answer<Created>(
      send(adminA, 'POST', '/console/processing-activities', activity, { key: keys[0] }),
      201,
    );
    const host = await answer<Created>(
      send(adminA, 'POST', '/console/processors', processor, { key: keys[1] }),
      201,
    );
    const hostAgain = await answer<Created>(
      send(adminA, 'POST', '/console/processors', processor, { key: keys[1] }),
      201,
    );

    expect(madeAgain.id).toBe(made.id);
    expect(hostAgain.id).toBe(host.id);
    expect(
      (await events(tenantA, 'privacy.processing_activity.changed')).filter(
        (e) => e.entity_id === made.id,
      ),
    ).toHaveLength(1);
    expect(
      (await send(adminB, 'GET', `/console/processing-activities/${made.id}`)).statusCode,
    ).toBe(404);
    const theirs = await answer<{ processors: Created[] }>(
      send(adminB, 'GET', '/console/processors'),
    );
    expect(theirs.processors.map((p) => p.id)).not.toContain(host.id);
  });
});
