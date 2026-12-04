// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring events in the audit log through the whole API against
// the test database, as app_api (ADR 0032): the list, the search and an
// export built from the search leave them out for a tenant administrator
// alone, whatever the filters, with full pages and no gap, and show them to
// one who is also the data protection lead. Neither sees another tenant's.

import { randomUUID } from 'node:crypto';

import { insertAuditEvent } from '@pixel-scientists/db';
import type { AuditSearch, AuditSearchPage } from '@pixel-scientists/domain/platform/audit-log';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import {
  captureLogs,
  smtpTestSettings,
  tenantId,
  testAuth,
  testSession,
} from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase, type ApiDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { PAGE_SIZE, auditExportRows } from '../platform/audit-log/index.ts';

interface Member {
  readonly userId: string;
  readonly tenant: TestTenant;
}

const ADMIN = ['tenant_admin'];
const DISCLOSER = ['tenant_admin', 'data_protection_lead'];

let api: FastifyInstance;
let database: ApiDatabase;
const auth = testAuth();
const logs = captureLogs();

let tenantA: TestTenant;
let tenantB: TestTenant;
let adminA: Member;
let discloserA: Member;
let adminB: Member;
let discloserB: Member;

async function addMember(tenant: TestTenant, roles: string[]): Promise<Member> {
  const userId = await createTestUser();
  await asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.membership', { tenant_id: tenant.id, user_id: userId, roles }),
  );
  return { userId, tenant };
}

/** Record each action in its own transaction, oldest first, so each event has its own time. */
async function record(tenant: TestTenant, actions: readonly string[]): Promise<void> {
  for (const action of actions) {
    await database.inTenant(tenantId(tenant.id), (tx) =>
      insertAuditEvent(tx, {
        requestId: randomUUID(),
        actorKind: 'system',
        actorId: null,
        action,
        entityType: action.slice(0, action.lastIndexOf('.')),
        entityId: randomUUID(),
        changes: {},
      }),
    );
  }
}

beforeAll(async () => {
  const { database: settings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41145',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'info', destination: logs.stream });
  database = openDatabase(settings, logger);

  [tenantA, tenantB] = await Promise.all([createTestTenant(), createTestTenant()]);
  [adminA, discloserA, adminB, discloserB] = await Promise.all([
    addMember(tenantA, ADMIN),
    addMember(tenantA, DISCLOSER),
    addMember(tenantB, ADMIN),
    addMember(tenantB, DISCLOSER),
  ]);
  await record(tenantA, [
    'platform.tenant.updated',
    'grants.monitoring.saved',
    'grants.decision.released',
    'grants.monitoring.withdrawn',
    'platform.member.invited',
  ]);
  await record(tenantB, ['grants.monitoring.saved']);

  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    auth: auth.module,
    ...composeModules({ publicTenants: database.publicTenants }),
  });
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

const headers = (member: Member) =>
  auth.as({
    app: 'console',
    session: testSession({ app: 'console', userId: member.userId, tenant: member.tenant.id }),
  });

async function list(
  member: Member,
  filters: Record<string, string> = {},
): Promise<AuditSearchPage> {
  const query = new URLSearchParams(filters).toString();
  const response = await api.inject({
    method: 'GET',
    url: `/api/console/audit-events${query === '' ? '' : `?${query}`}`,
    headers: headers(member),
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<AuditSearchPage>();
}

async function search(member: Member, body: AuditSearch = {}): Promise<AuditSearchPage> {
  const response = await api.inject({
    method: 'POST',
    url: '/api/console/audit-events/search',
    headers: headers(member),
    payload: body,
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<AuditSearchPage>();
}

const actions = (page: AuditSearchPage) => page.events.map((event) => event.action);

/** Every page the search finds for `member`, following the cursor to the end. */
async function searchAll(member: Member): Promise<AuditSearchPage[]> {
  const pages = [await search(member)];
  for (let cursor = pages[0]?.nextCursor; cursor; cursor = pages.at(-1)?.nextCursor) {
    pages.push(await search(member, { cursor }));
  }
  return pages;
}

/** The action column of an export whose pages come from the search, as the export job reads them. */
async function exportedActions(member: Member, filters: AuditSearch = {}): Promise<string[]> {
  const rows: string[] = [];
  for await (const row of auditExportRows((body) => search(member, body), filters, 'UTC')) {
    rows.push(String(row[5]));
  }
  return rows;
}

const EMPTY: AuditSearchPage = { events: [], nextCursor: null };
const visibleInA = [
  'platform.member.invited',
  'grants.decision.released',
  'platform.tenant.updated',
];
const allInA = [
  'platform.member.invited',
  'grants.monitoring.withdrawn',
  'grants.decision.released',
  'grants.monitoring.saved',
  'platform.tenant.updated',
];

describe('a tenant administrator without grants.monitoring.disclose', { timeout: 30_000 }, () => {
  it('gets no monitoring event from the list or the search with no filter', async () => {
    for (const page of [await list(adminA), await search(adminA)]) {
      expect(actions(page)).toEqual(visibleInA);
      expect(page.nextCursor).toBeNull();
    }
  });

  it('cannot bring them back with an entity type, action or module filter', async () => {
    const filters: Record<string, string>[] = [
      { entityType: 'grants.monitoring' },
      { action: 'grants.monitoring.saved' },
      { action: 'grants.monitoring.withdrawn' },
    ];
    for (const filter of filters) {
      expect(await search(adminA, filter), JSON.stringify(filter)).toEqual(EMPTY);
      expect(await list(adminA, filter), JSON.stringify(filter)).toEqual(EMPTY);
    }
    for (const page of [
      await search(adminA, { module: 'grants' }),
      await list(adminA, { module: 'grants' }),
    ]) {
      expect(actions(page)).toEqual(['grants.decision.released']);
    }
  });

  it('gets no monitoring event in an export', async () => {
    expect(await exportedActions(adminA)).toEqual(visibleInA);
    expect(await exportedActions(adminA, { entityType: 'grants.monitoring' })).toEqual([]);
  });
});

describe('a tenant administrator who is also the data protection lead', { timeout: 30_000 }, () => {
  it('sees monitoring events in the list, the search and an export', async () => {
    expect(actions(await list(discloserA))).toEqual(allInA);
    expect(actions(await search(discloserA))).toEqual(allInA);
    expect(await exportedActions(discloserA)).toEqual(allInA);
  });

  it('finds them with the entity type, action and module filters', async () => {
    expect(actions(await search(discloserA, { entityType: 'grants.monitoring' }))).toEqual([
      'grants.monitoring.withdrawn',
      'grants.monitoring.saved',
    ]);
    expect(actions(await search(discloserA, { action: 'grants.monitoring.saved' }))).toEqual([
      'grants.monitoring.saved',
    ]);
    expect(actions(await list(discloserA, { module: 'grants' }))).toEqual([
      'grants.monitoring.withdrawn',
      'grants.decision.released',
      'grants.monitoring.saved',
    ]);
  });
});

describe('paging past withheld events', { timeout: 60_000 }, () => {
  // Newest first: 50 visible events, a monitoring event, 50 visible (a full
  // page of visible events ends here), a monitoring event, then 2 visible.
  const half = PAGE_SIZE / 2;
  const newestFirst = [
    ...Array<string>(half).fill('platform.tenant.updated'),
    'grants.monitoring.saved',
    ...Array<string>(half).fill('platform.tenant.updated'),
    'grants.monitoring.withdrawn',
    'platform.member.invited',
    'platform.member.invited',
  ];
  const visible = newestFirst.filter((action) => !action.startsWith('grants.monitoring.'));
  let admin: Member;
  let discloser: Member;
  beforeAll(async () => {
    const tenant = await createTestTenant();
    [admin, discloser] = await Promise.all([
      addMember(tenant, ADMIN),
      addMember(tenant, DISCLOSER),
    ]);
    await record(tenant, [...newestFirst].reverse());
  }, 60_000);

  it('fills every page with visible events, so a withheld one leaves no gap', async () => {
    const pages = await searchAll(admin);
    expect(pages.map((page) => page.events.length)).toEqual([PAGE_SIZE, 2]);
    const events = pages.flatMap((page) => page.events);
    expect(events.map((event) => event.action)).toEqual(visible);
    expect(new Set(events.map((event) => event.id)).size).toBe(visible.length);
    expect(await exportedActions(admin)).toEqual(visible);
  });

  it('pages through every event for the data protection lead', async () => {
    const pages = await searchAll(discloser);
    expect(pages.map((page) => page.events.length)).toEqual([
      PAGE_SIZE,
      newestFirst.length - PAGE_SIZE,
    ]);
    expect(pages.flatMap(actions)).toEqual(newestFirst);
  });
});

describe('another tenant', { timeout: 30_000 }, () => {
  it('never shows its monitoring events, even to a member with both permissions', async () => {
    const inB = await search(discloserB);
    expect(actions(inB)).toEqual(['grants.monitoring.saved']);
    expect(await search(adminB)).toEqual(EMPTY);

    const inA = await search(discloserA, { entityType: 'grants.monitoring' });
    expect(actions(inA)).toEqual(['grants.monitoring.withdrawn', 'grants.monitoring.saved']);
    expect(inA.events.map((event) => event.id)).not.toContain(inB.events[0]?.id);
  });
});
