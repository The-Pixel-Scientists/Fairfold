// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The insight handlers against the test database, as app_api, each call in its
// own tenant transaction, for two tenants. Audit events are checked against
// the real classification and configuration versions against the real diff
// schemas. Grants' counts are a stand-in that records what it was asked, with
// invented option values a leak would be easy to find by.

import { randomUUID } from 'node:crypto';

import { configDiffSchemas } from '@pixel-scientists/domain/platform/settings';
import {
  addDays,
  isAuditAction,
  permissionsFor,
  roles,
  todayIn,
  type ModuleId,
  type Role,
} from '@pixel-scientists/domain/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { keptChanges } from '../../../../packages/db/src/audit.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import {
  disclosureFloor,
  insightAuditActions,
  insightRoutes,
  monitoringReportSchema,
  readyMadeDashboardSchema,
  type ColumnValues,
  type Dashboard,
  type ReadyMadeList,
  type ReportDefinitionInput,
} from '../contracts/index.ts';
import type {
  InsightContext,
  MonitoringCounts,
  MonitoringRoundList,
  Tx,
  WarehouseRead,
} from './context.ts';
import { insightHandlers } from './index.ts';
import { serverRefusals } from './messages.ts';
import { insightRefusals } from '../contracts/index.ts';

class Refused extends Error {
  readonly status: number;
  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
  }
}

/** What the stand-in for grants answers, and what it was asked. */
let answer: MonitoringCounts;
const asked: unknown[][] = [];

/** What the stand-in for the warehouse answers, and the tables it was asked for. */
let warehouse: WarehouseRead = { status: 'unavailable' };
/** Tables answered apart from `warehouse`, such as the ones that name records. */
let otherTables: Partial<Record<string, WarehouseRead>> = {};
const tablesAsked: string[] = [];

const handlers = insightHandlers({
  notFound: () => new Refused(404, 'Not found'),
  refuse: (status, detail) => new Refused(status, detail),
  monitoringCounts: (_tx, roundIds) => {
    asked.push([...roundIds]);
    return Promise.resolve(answer);
  },
  monitoringRounds: () => Promise.resolve(roundList),
  tenantWords: () => Promise.resolve({ 'outcome.accepted': 'Funded' }),
  warehouseRows: (_tx, table) => {
    tablesAsked.push(table);
    return Promise.resolve(otherTables[table] ?? warehouse);
  },
  toolsOn: () => Promise.resolve(toolsOn),
});

/** What the stand-in for the platform says is on. */
const toolsOn: ReadonlySet<ModuleId> = new Set(['party', 'grants', 'governance', 'passport']);

/** What the stand-in for grants lists as the rounds with a monitoring form. */
let roundList: MonitoringRoundList = { status: 'grants_off' };

interface Staff {
  readonly tenant: TestTenant;
  readonly member: string;
  /** Every tool's records unless a test says otherwise. */
  readonly roles?: readonly Role[];
}

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Staff;
let b: Staff;

const staff = async (): Promise<Staff> => {
  const tenant = await createTestTenant();
  return { tenant, member: await asMigratorIn(tenant.id, (client) => addMember(client, tenant)) };
};

interface Recorded {
  readonly audit: { action: string; entityId: string; changes?: object }[];
  readonly config: { entityType: string; entityId: string; diff: unknown }[];
}

/** A request's context that keeps what a handler wrote, after checking it as the platform would. */
function request(who: Staff) {
  const wrote: Recorded = { audit: [], config: [] };
  const after: (() => Promise<void>)[] = [];
  const context: InsightContext = {
    audit: {
      record: (event) => {
        expect(isAuditAction(event.action)).toBe(true);
        expect(insightAuditActions).toContain(event.action);
        keptChanges(event.changes ?? {});
        wrote.audit.push(event);
        return Promise.resolve();
      },
    },
    config: {
      record: (
        entityType: 'insight.report_definition' | 'insight.disclosure_rule',
        entityId,
        diff,
      ) => {
        expect(() => configDiffSchemas[entityType].parse(diff)).not.toThrow();
        wrote.config.push({ entityType, entityId, diff });
        return Promise.resolve();
      },
    },
    membership: {
      id: who.member,
      permissions: new Set(
        permissionsFor([...(who.roles ?? ['tenant_admin', 'programme_manager'])], 'console'),
      ),
    },
    requestId: randomUUID(),
    afterCommit: (work) => {
      after.push(work);
    },
  };
  return { context, wrote, after };
}

const inTenant = <T>(who: Staff, work: (tx: Tx) => Promise<T>): Promise<T> =>
  withTenant(db, trustedTenantId(who.tenant.id), work);

const asMigrator = <T>(who: Staff, sql: string, values: unknown[] = []) =>
  asMigratorIn(who.tenant.id, async (client) => (await client.query<T & object>(sql, values)).rows);

/** Calls a handler as `who`, in a transaction of its own, with the context it was given. */
function call(who: Staff, name: keyof typeof handlers, input: object = {}) {
  const { context, wrote, after } = request(who);
  const run = () =>
    inTenant(who, (tx) =>
      (handlers[name] as (args: object) => Promise<unknown>)({ tx, context, input }),
    );
  return { run, wrote, after, result: run };
}

const round = randomUUID();
const monitoringBody = (change: object = {}): ReportDefinitionInput => ({
  kind: 'monitoring',
  name: `Ethnic group ${randomUUID()}`,
  description: null,
  source: 'f_group',
  groupBy: {},
  filters: { [randomUUID()]: { field: 'round', operator: 'eq', value: round } },
  ...change,
});

const warehouseBody = (): ReportDefinitionInput =>
  ({
    kind: 'warehouse',
    name: `Awards ${randomUUID()}`,
    description: 'Awards by programme.',
    source: 'grants_application',
    measures: { [randomUUID()]: 'count' },
    groupBy: {},
    filters: {},
  }) as unknown as ReportDefinitionInput;

const shown = (count: number) => ({ suppressed: false, count });

/** A round whose applicants are still waiting to hear, so nothing is split. */
const unsplit = { settled: false, stages: [], groups: [] };

async function made(who: Staff, body: ReportDefinitionInput = monitoringBody()) {
  const { run, wrote } = call(who, 'createReportDefinition', { body });
  const report = (await run()) as { id: string; version: number };
  return { report, wrote, body };
}

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_api', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [a, b] = await Promise.all([staff(), staff()]);
}, 60_000);

afterAll(async () => {
  await db.destroy();
});

describe('the routes', () => {
  it('are for the console, and none is held by a reviewer or an applicant', () => {
    for (const route of Object.values(insightRoutes)) {
      expect(route.audience).toBe('console');
      for (const role of ['reviewer', 'applicant'] as const) {
        expect(roles[role].permissions as readonly string[]).not.toContain(route.permission);
      }
    }
  });

  it('give the monitoring permission to the analyst alone, and the rule to the tenant admin alone', () => {
    const holders = (permission: string) =>
      Object.entries(roles)
        .filter(([, role]) => (role.permissions as readonly string[]).includes(permission))
        .map(([name]) => name);

    expect(holders('insight.monitoring.report')).toEqual(['analyst']);
    expect(holders('insight.disclosure_rules.manage')).toEqual(['tenant_admin']);
  });
});

describe('report definitions', () => {
  it('are made with a first version, a configuration version and an audit event', async () => {
    const { report, wrote, body } = await made(a);

    expect(report).toMatchObject({ version: 1, name: body.name, kind: 'monitoring' });
    expect(wrote.config).toMatchObject([
      { entityType: 'insight.report_definition', entityId: report.id },
    ]);
    expect(wrote.audit).toMatchObject([
      {
        action: 'insight.report_definition.created',
        entityId: report.id,
        changes: { 'insight.report_definition.name': { after: body.name } },
      },
    ]);
    const { reports } = (await call(a, 'listReportDefinitions').run()) as {
      reports: { id: string }[];
    };
    expect(reports.map(({ id }) => id)).toContain(report.id);
  });

  it('keep their first name for another, and refuse a second report of the same name', async () => {
    const first = await made(a);
    await expect(
      call(a, 'createReportDefinition', { body: monitoringBody({ name: first.body.name }) }).run(),
    ).rejects.toThrow(serverRefusals.nameTaken);
  });

  it('are changed with the next version, and a save that changes nothing writes nothing', async () => {
    const { report, body } = await made(a);
    const params = { reportId: report.id };

    const same = call(a, 'updateReportDefinition', { params, body });
    expect(await same.run()).toMatchObject({ version: 1 });
    expect(same.wrote).toEqual({ audit: [], config: [] });

    const renamed = call(a, 'updateReportDefinition', {
      params,
      body: { ...body, name: `${body.name} renamed` },
    });
    expect(await renamed.run()).toMatchObject({ version: 2 });
    expect(renamed.wrote.config).toMatchObject([
      { diff: [{ path: 'name', to: `${body.name} renamed` }] },
    ]);
    expect(renamed.wrote.audit).toMatchObject([
      { action: 'insight.report_definition.changed', entityId: report.id },
    ]);
  });

  it('record a filter that moved to another round, without its value', async () => {
    const { report, body } = await made(a);
    const [id] = Object.keys(body.filters);
    const moved = {
      ...body,
      filters: { [id ?? '']: { field: 'round', operator: 'eq', value: randomUUID() } },
    };

    const change = call(a, 'updateReportDefinition', {
      params: { reportId: report.id },
      body: moved,
    });
    expect(await change.run()).toMatchObject({ version: 2 });
    expect(JSON.stringify(change.wrote)).not.toContain(round);
    expect(change.wrote.config).toHaveLength(1);
  });

  it('are archived once, and then change no more', async () => {
    const { report, body } = await made(a);
    const params = { reportId: report.id };
    const first = call(a, 'archiveReportDefinition', { params });

    expect(await first.run()).not.toMatchObject({ archivedAt: null });
    expect(first.wrote.audit).toMatchObject([{ action: 'insight.report_definition.archived' }]);
    const again = call(a, 'archiveReportDefinition', { params });
    await again.run();
    expect(again.wrote.audit).toEqual([]);
    await expect(call(a, 'updateReportDefinition', { params, body }).run()).rejects.toThrow(
      insightRefusals.archived,
    );
  });

  it('keep their kind', async () => {
    const { report } = await made(a);

    await expect(
      call(a, 'updateReportDefinition', {
        params: { reportId: report.id },
        body: warehouseBody(),
      }).run(),
    ).rejects.toThrow(insightRefusals.kindFixed);
  });

  it('read as missing to another tenant, which changes nothing of the first tenant’s', async () => {
    const { report, body } = await made(a);
    const params = { reportId: report.id };
    const unknown = { reportId: randomUUID() };

    for (const [name, input] of [
      ['getReportDefinition', { params }],
      ['updateReportDefinition', { params, body }],
      ['archiveReportDefinition', { params }],
      ['runMonitoringReport', { params }],
    ] as const) {
      const outside = call(b, name, input);
      await expect(outside.run(), name).rejects.toMatchObject({ status: 404 });
      await expect(call(b, name, { ...input, params: unknown }).run(), name).rejects.toMatchObject({
        status: 404,
      });
      expect(outside.wrote).toEqual({ audit: [], config: [] });
    }
    const { reports } = (await call(b, 'listReportDefinitions').run()) as {
      reports: { id: string }[];
    };
    expect(reports.map(({ id }) => id)).not.toContain(report.id);
    expect(await call(a, 'getReportDefinition', { params }).run()).toMatchObject({ version: 1 });
  });
});

describe('the disclosure rule', () => {
  it('is the platform floor until the tenant sets one', async () => {
    const rule = await call(a, 'getDisclosureRule').run();

    expect(rule).toEqual({ version: null, ...disclosureFloor, updatedAt: null });
  });

  it('is set, then raised, with a version, a configuration version and an audit event each time', async () => {
    const tenant = await staff();
    const first = call(tenant, 'updateDisclosureRule', {
      body: { threshold: 15, minimumGroup: 30 },
    });

    expect(await first.run()).toMatchObject({ version: 1, threshold: 15, minimumGroup: 30 });
    expect(first.wrote.config).toMatchObject([
      {
        entityType: 'insight.disclosure_rule',
        diff: [
          { field: 'threshold', from: 10, to: 15 },
          { field: 'minimumGroup', from: 20, to: 30 },
        ],
      },
    ]);
    expect(first.wrote.audit).toMatchObject([
      {
        action: 'insight.disclosure_rule.changed',
        changes: { 'insight.disclosure_rule.threshold': { before: 10, after: 15 } },
      },
    ]);

    const raised = call(tenant, 'updateDisclosureRule', {
      body: { threshold: 20, minimumGroup: 30 },
    });
    expect(await raised.run()).toMatchObject({ version: 2, threshold: 20 });
    expect(raised.wrote.config).toMatchObject([
      { diff: [{ field: 'threshold', from: 15, to: 20 }] },
    ]);

    const same = call(tenant, 'updateDisclosureRule', {
      body: { threshold: 20, minimumGroup: 30 },
    });
    expect(await same.run()).toMatchObject({ version: 2 });
    expect(same.wrote).toEqual({ audit: [], config: [] });
  });

  it('is held at the floor by the database too, and is another tenant’s own', async () => {
    const tenant = await staff();
    await call(tenant, 'updateDisclosureRule', { body: { threshold: 12, minimumGroup: 25 } }).run();

    await expect(
      asMigrator(tenant, 'UPDATE insight.disclosure_rule SET threshold = 9, version = version + 1'),
    ).rejects.toThrow(/disclosure_rule_threshold_floor/);
    await expect(
      asMigrator(
        tenant,
        'UPDATE insight.disclosure_rule SET minimum_group = 19, version = version + 1',
      ),
    ).rejects.toThrow(/disclosure_rule_minimum_group_floor/);
    expect(await call(a, 'getDisclosureRule').run()).toMatchObject({ threshold: 10 });
  });
});

describe('the rounds a monitoring report can count', () => {
  it('lists grants’ rounds as titles, and none when grants is off', async () => {
    roundList = {
      status: 'listed',
      rounds: [
        {
          id: round,
          title: 'Spring 2027',
          programmeTitle: 'Community Spaces Fund',
          closesAt: new Date('2027-04-12T11:00:00Z'),
        },
      ],
    };
    expect(await call(a, 'listMonitoringRounds').run()).toEqual({
      rounds: [
        {
          id: round,
          title: 'Spring 2027',
          programmeTitle: 'Community Spaces Fund',
          closesAt: '2027-04-12T11:00:00.000Z',
        },
      ],
    });
    roundList = { status: 'grants_off' };
    expect(await call(a, 'listMonitoringRounds').run()).toEqual({ rounds: [] });
  });
});

describe('a monitoring run', () => {
  const group = (...options: [string, number][]): MonitoringCounts => ({
    status: 'counted',
    rounds: [
      {
        roundId: round,
        responses: options.reduce((total, [, count]) => total + count, 0),
        ...unsplit,
        questions: [
          {
            fieldId: 'f_group',
            options: options.map(([value, count]) => ({ value, count, cells: [] })),
          },
        ],
      },
    ],
  });

  const insightRows = (who: Staff) =>
    asMigrator<{ n: number }>(
      who,
      `SELECT (SELECT count(*) FROM insight.report_definition)::int
            + (SELECT count(*) FROM insight.publication_run)::int
            + (SELECT count(*) FROM app.file)::int AS n`,
    );

  it('answers only the suppressed table, counting by the round alone, and audits it without a count', async () => {
    const { report } = await made(a);
    answer = group(['marker_one', 40], ['marker_two', 3], ['marker_three', 17]);
    asked.length = 0;
    const before = await insightRows(a);

    const run = call(a, 'runMonitoringReport', { params: { reportId: report.id } });
    const response = (await run.run()) as ReturnType<typeof monitoringReportSchema.parse>;

    expect(monitoringReportSchema.safeParse(response).success).toBe(true);
    expect(asked).toEqual([[round]]);
    expect(response).toMatchObject({
      reportId: report.id,
      reportVersion: 1,
      disclosureRule: { version: null, ...disclosureFloor },
      result: { status: 'shown' },
    });
    const text = JSON.stringify(response);
    expect(text).not.toMatch(/"count":(3|17)\b/);
    expect(text).toContain('"count":40');
    expect(run.wrote.config).toEqual([]);
    expect(run.wrote.audit).toEqual([
      {
        action: 'insight.monitoring_report.run',
        entityId: report.id,
        changes: {
          'insight.report_definition.version': { after: 1 },
          'insight.disclosure_rule.version': { after: null },
        },
      },
    ]);
    expect(JSON.stringify(run.wrote)).not.toMatch(/marker_|f_group/);
    expect(await insightRows(a)).toEqual(before);
  });

  it('withholds a table over too few responses, and still audits the run', async () => {
    const { report } = await made(a);
    answer = group(['marker_one', 8], ['marker_two', 5]);

    const run = call(a, 'runMonitoringReport', { params: { reportId: report.id } });

    expect(await run.run()).toMatchObject({ result: { status: 'withheld' } });
    expect(run.wrote.audit).toMatchObject([{ action: 'insight.monitoring_report.run' }]);
  });

  it('applies the tenant’s own rule, and names its version', async () => {
    const tenant = await staff();
    await call(tenant, 'updateDisclosureRule', { body: { threshold: 15, minimumGroup: 30 } }).run();
    const { report } = await made(tenant);
    answer = group(['marker_one', 40], ['marker_two', 12], ['marker_three', 30]);

    const response = (await call(tenant, 'runMonitoringReport', {
      params: { reportId: report.id },
    }).run()) as { disclosureRule: object; result: { table: { rows: { total: object }[] } } };

    expect(response.disclosureRule).toEqual({ version: 1, threshold: 15, minimumGroup: 30 });
    expect(response.result.table.rows[1]?.total).toEqual({ suppressed: true });
  });

  it('is refused while grants is off, with no audit event and nothing counted', async () => {
    const { report } = await made(a);
    answer = { status: 'grants_off' };

    const run = call(a, 'runMonitoringReport', { params: { reportId: report.id } });

    await expect(run.run()).rejects.toThrow(serverRefusals.needsGrants);
    expect(run.wrote.audit).toEqual([]);
  });

  it('is refused for a warehouse report, an archived one and a filter it cannot count by', async () => {
    const warehouse = await made(a, warehouseBody());
    const archived = await made(a);
    await call(a, 'archiveReportDefinition', { params: { reportId: archived.report.id } }).run();
    const programme = await made(
      a,
      monitoringBody({
        filters: { [randomUUID()]: { field: 'programme', operator: 'eq', value: randomUUID() } },
      }),
    );
    asked.length = 0;

    for (const [report, message] of [
      [warehouse.report, insightRefusals.notMonitoring],
      [archived.report, insightRefusals.archived],
      [programme.report, serverRefusals.oneRound],
    ] as const) {
      await expect(
        call(a, 'runMonitoringReport', { params: { reportId: report.id } }).run(),
      ).rejects.toThrow(message);
    }
    expect(asked).toEqual([]);
  });

  it('counts a year of recruitment as totals, with no breakdown, while Recruitment is on', async () => {
    const t = await staff();
    const counted = group(['marker_one', 40], ['marker_two', 30]);
    if (counted.status !== 'counted') throw new Error('Nothing was counted.');
    const year = {
      ...counted,
      rounds: counted.rounds.map((one) => ({ ...one, settled: true, totalsOnly: true as const })),
    };
    answer = year;
    const { report } = await made(t);
    expect(
      await call(t, 'runMonitoringReport', { params: { reportId: report.id } }).run(),
    ).toMatchObject({ result: { status: 'shown' } });

    const split = await made(t, monitoringBody({ groupBy: { [randomUUID()]: 'outcome' } }));
    const run = call(t, 'runMonitoringReport', { params: { reportId: split.report.id } });
    await expect(run.run()).rejects.toThrow(serverRefusals.totalsOnly);
    expect(run.wrote.audit).toEqual([]);

    answer = { status: 'recruitment_off' };
    await expect(
      call(t, 'runMonitoringReport', { params: { reportId: report.id } }).run(),
    ).rejects.toThrow(serverRefusals.needsRecruitment);
  });

  it('is refused with a breakdown while an applicant waits to hear, and records no run', async () => {
    const t = await staff();
    answer = group(['marker_one', 40], ['marker_two', 30]);
    for (const breakdown of ['outcome', 'stage_reached']) {
      const { report } = await made(t, monitoringBody({ groupBy: { [randomUUID()]: breakdown } }));
      const run = call(t, 'runMonitoringReport', { params: { reportId: report.id } });
      await expect(run.run()).rejects.toThrow(serverRefusals.notSettled);
      expect(run.wrote.audit).toEqual([]);
    }
    expect(await runRows(t)).toEqual([]);
  });

  it('counts only the tenant’s own report, never another’s answers', async () => {
    const { report } = await made(a);
    answer = group(['marker_one', 40], ['marker_two', 30]);
    asked.length = 0;

    await expect(
      call(b, 'runMonitoringReport', { params: { reportId: report.id } }).run(),
    ).rejects.toMatchObject({
      status: 404,
    });
    expect(asked).toEqual([]);
  });
});

const runRows = (who: Staff) =>
  asMigrator<Record<string, unknown>>(
    who,
    `SELECT id, report_id, report_version, kind, outcome, disclosure_rule_version, question,
            breakdown, filter_field, filter_id, round_ids, population, shown_table, created_by
       FROM insight.report_run ORDER BY created_at, id`,
  );

const rowsOf = (...rows: Record<string, string | number | boolean | null>[]): WarehouseRead => ({
  status: 'rows',
  columns: [...new Set(rows.flatMap((row) => Object.keys(row)))],
  rows,
});

interface Result {
  run: { id: string; outcome: string; kind: string };
  columns: { itemId: string; role: string }[];
  rows: unknown[][];
  truncated: boolean;
  names: Record<string, Record<string, string>>;
}

describe('a warehouse run', () => {
  const [byStatus, count, amount] = [randomUUID(), randomUUID(), randomUUID()];
  const applications = () =>
    rowsOf(
      ...['submitted', 'submitted', 'withdrawn', 'decided', 'submitted', 'decided'].map(
        (status) => ({ id: randomUUID(), status }),
      ),
    );
  const body = (change: object): ReportDefinitionInput => ({
    kind: 'warehouse',
    name: `Run ${randomUUID()}`,
    description: null,
    source: 'grants_application',
    measures: { [count]: 'count' },
    groupBy: {},
    filters: {},
    ...change,
  });

  const run = async (who: Staff, change: object) => {
    const { report } = await made(who, body(change));
    const attempt = call(who, 'runReport', { params: { reportId: report.id } });
    return { report, ...attempt, result: () => attempt.run() as Promise<Result> };
  };

  it('counts and groups the warehouse rows, filtered, and keeps only who ran it', async () => {
    const t = await staff();
    warehouse = applications();
    const { report, result, wrote } = await run(t, {
      groupBy: { [byStatus]: 'status' },
      filters: { [randomUUID()]: { field: 'status', operator: 'ne', value: 'withdrawn' } },
    });

    const response = await result();

    expect(response.columns).toEqual([
      { itemId: byStatus, role: 'group' },
      { itemId: count, role: 'measure' },
    ]);
    expect(response.rows).toEqual([
      ['decided', 2],
      ['submitted', 3],
    ]);
    expect(response.truncated).toBe(false);
    expect(response.run).toMatchObject({ kind: 'warehouse', outcome: 'shown', reportVersion: 1 });
    expect(wrote.audit).toEqual([
      {
        action: 'insight.report.run',
        entityId: report.id,
        changes: { 'insight.report_definition.version': { after: 1 } },
      },
    ]);
    expect(await runRows(t)).toMatchObject([
      {
        id: response.run.id,
        kind: 'warehouse',
        outcome: 'shown',
        created_by: t.member,
        shown_table: null,
        population: null,
        round_ids: null,
        question: null,
      },
    ]);
  });

  it('adds up, takes the least and most, and averages the values that are there', async () => {
    const t = await staff();
    warehouse = rowsOf(
      { currency: 'GBP', amount_minor: 100, committed_on: '2026-04-01' },
      { currency: 'GBP', amount_minor: 250, committed_on: '2026-05-01' },
      { currency: 'GBP', amount_minor: 400, committed_on: '2026-06-01' },
      { currency: 'GBP', amount_minor: null, committed_on: '2026-07-01' },
      { currency: 'USD', amount_minor: 10, committed_on: '2026-04-01' },
      { currency: 'USD', amount_minor: 99, committed_on: '2026-09-01' },
    );
    // A report keeps its items in the order of their ids, as the database sorts a document's keys.
    const ids = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    const { result } = await run(t, {
      source: 'commitment',
      groupBy: { [byStatus]: 'currency' },
      measures: {
        [ids[0] as string]: 'sum.amount_minor',
        [ids[1] as string]: 'min.amount_minor',
        [ids[2] as string]: 'max.amount_minor',
        [ids[3] as string]: 'average.amount_minor',
        [ids[4] as string]: 'count',
      },
      filters: { [amount]: { field: 'committed_on', operator: 'lt', value: '2026-08-01' } },
    });

    expect((await result()).rows).toEqual([
      ['GBP', 750, 100, 400, 250, 4],
      ['USD', 10, 10, 10, 10, 1],
    ]);
  });

  it('adds up figures with decimal places to the penny, by a column of an outcomes table', async () => {
    const t = await staff();
    const first = '00000000-0000-4000-8000-0000000000a1';
    const second = '00000000-0000-4000-8000-0000000000a2';
    warehouse = rowsOf(
      { indicator_id: first, value: 0.1, source: 'manual' },
      { indicator_id: first, value: 0.2, source: 'monitoring_report' },
      { indicator_id: second, value: 41.75, source: 'manual' },
      { indicator_id: second, value: 8.25, source: 'manual' },
    );
    const ids = [1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    const { result } = await run(t, {
      source: 'impact_result',
      groupBy: { [byStatus]: 'indicator_id' },
      measures: { [ids[0] as string]: 'sum.value', [ids[1] as string]: 'count' },
    });

    expect((await result()).rows).toEqual([
      [first, 0.3, 2],
      [second, 50, 2],
    ]);
  });

  it('answers one row of totals with no grouping, and says when it cuts a long answer', async () => {
    const t = await staff();
    warehouse = rowsOf({ amount_minor: null });
    const [first, second] = [1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    const totals = await run(t, {
      source: 'commitment',
      measures: { [first as string]: 'count', [second as string]: 'sum.amount_minor' },
    });
    expect((await totals.result()).rows).toEqual([[1, null]]);

    warehouse = rowsOf(...Array.from({ length: 1001 }, () => ({ id: randomUUID() })));
    const long = await run(t, { groupBy: { [byStatus]: 'id' } });
    const response = await long.result();
    expect(response.rows).toHaveLength(1000);
    expect(response.truncated).toBe(true);
  });

  it('groups a time by month on the funder’s calendar, with a row for each month between', async () => {
    const t = await staff();
    warehouse = rowsOf(
      { id: randomUUID(), submitted_at: '2026-04-10T10:00:00.000Z' },
      // Half past midnight on 1 July in London, still 30 June in UTC.
      { id: randomUUID(), submitted_at: '2026-06-30T23:30:00.000Z' },
      { id: randomUUID(), submitted_at: '2026-04-28T09:00:00.000Z' },
    );
    const { result } = await run(t, { groupBy: { [byStatus]: 'month.submitted_at' } });
    expect((await result()).rows).toEqual([
      ['2026-04', 2],
      ['2026-05', 0],
      ['2026-06', 0],
      ['2026-07', 1],
    ]);

    // A date column by quarter and year, as text that sorts in the order it happened.
    warehouse = rowsOf(
      { amount_minor: 100, committed_on: '2025-12-31' },
      { amount_minor: 250, committed_on: '2026-02-01' },
      { amount_minor: 400, committed_on: '2026-07-15' },
    );
    const sum = '00000000-0000-4000-8000-000000000001';
    const quarters = await run(t, {
      source: 'commitment',
      groupBy: { [byStatus]: 'quarter.committed_on' },
      measures: { [sum]: 'sum.amount_minor' },
    });
    expect((await quarters.result()).rows).toEqual([
      ['2025-Q4', 100],
      ['2026-Q1', 250],
      ['2026-Q2', 0],
      ['2026-Q3', 400],
    ]);
    const years = await run(t, {
      source: 'commitment',
      groupBy: { [byStatus]: 'year.committed_on' },
      measures: { [sum]: 'sum.amount_minor' },
    });
    expect((await years.result()).rows).toEqual([
      ['2025', 100],
      ['2026', 650],
    ]);

    // By the funder's financial year: April, unless it says otherwise (#330).
    const financialYears = () =>
      run(t, {
        source: 'commitment',
        groupBy: { [byStatus]: 'financial_year.committed_on' },
        measures: { [sum]: 'sum.amount_minor' },
      });
    expect((await (await financialYears()).result()).rows).toEqual([
      ['2025-04/2026-03', 350],
      ['2026-04/2027-03', 400],
    ]);
    await asMigratorIn(t.tenant.id, (client) =>
      client.query('UPDATE app.tenant SET fiscal_year_start_month = 1 WHERE id = $1', [
        t.tenant.id,
      ]),
    );
    expect((await (await financialYears()).result()).rows).toEqual([
      ['2025-01/2025-12', 100],
      ['2026-01/2026-12', 650],
    ]);
  });

  it('compares a day with the funder’s own today, worked out as it runs', async () => {
    const t = await staff();
    const today = todayIn('Europe/London');
    // Late yesterday evening in London is before today, whatever day it is in UTC.
    const midnight = new Date(`${today}T00:00:00.000Z`).getTime();
    warehouse = rowsOf(
      { due_on: addDays(today, -1), sent_at: new Date(midnight - 12 * 3_600_000).toISOString() },
      { due_on: today, sent_at: new Date(midnight + 12 * 3_600_000).toISOString() },
      { due_on: addDays(today, 40), sent_at: null },
      { due_on: null, sent_at: null },
    );
    const counting = async (field: string, operator: string, value: string) => {
      const { result } = await run(t, {
        source: 'grants_payment',
        filters: { [randomUUID()]: { field, operator, value } },
      });
      return (await result()).rows;
    };
    expect(await counting('due_on', 'lt', 'day:today')).toEqual([[1]]);
    expect(await counting('due_on', 'gte', 'day:today')).toEqual([[2]]);
    expect(await counting('due_on', 'lte', 'day:in_30_days')).toEqual([[2]]);
    expect(await counting('sent_at', 'eq', 'day:today')).toEqual([[1]]);
    expect(await counting('sent_at', 'lt', today)).toEqual([[1]]);
  });

  it('keeps a month with no money in it, for each currency (#874)', async () => {
    const t = await staff();
    warehouse = rowsOf(
      { amount_minor: 100, currency: 'GBP', committed_on: '2026-01-31' },
      { amount_minor: 250, currency: 'EUR', committed_on: '2026-02-01' },
      { amount_minor: 400, currency: 'GBP', committed_on: '2026-03-15' },
    );
    const { result } = await run(t, {
      source: 'commitment',
      groupBy: {
        '00000000-0000-4000-8000-000000000001': 'month.committed_on',
        '00000000-0000-4000-8000-000000000002': 'currency',
      },
      measures: { '00000000-0000-4000-8000-000000000003': 'sum.amount_minor' },
    });
    expect((await result()).rows).toEqual([
      ['2026-01', 'EUR', 0],
      ['2026-01', 'GBP', 100],
      ['2026-02', 'EUR', 250],
      ['2026-02', 'GBP', 0],
      ['2026-03', 'EUR', 0],
      ['2026-03', 'GBP', 400],
    ]);
  });

  it('names the programmes and organisations it groups by, and leaves an unknown id unnamed', async () => {
    const t = await staff();
    const [fund, gone, trust] = [randomUUID(), randomUUID(), randomUUID()];
    warehouse = rowsOf(
      { programme_id: fund, organisation_id: trust, amount_minor: 100 },
      { programme_id: gone, organisation_id: trust, amount_minor: 50 },
    );
    otherTables = {
      programme: rowsOf({ id: fund, title: 'Young Makers Fund' }),
      organisation: rowsOf({ id: trust, name: 'Riverside Community Trust' }),
    };
    const byTrust = randomUUID();
    const { result } = await run(t, {
      source: 'commitment',
      groupBy: { [byStatus]: 'programme_id', [byTrust]: 'organisation_id' },
    });
    const response = await result();
    otherTables = {};
    expect(response.names).toEqual({
      [byStatus]: { [fund]: 'Young Makers Fund' },
      [byTrust]: { [trust]: 'Riverside Community Trust' },
    });
  });

  it('is refused for what it cannot read, and a refusal records no run', async () => {
    const t = await staff();
    const monitoring = await made(t);
    const archived = await run(t, {});
    await call(t, 'archiveReportDefinition', { params: { reportId: archived.report.id } }).run();
    const unknownColumn = await run(t, { groupBy: { [byStatus]: 'applicant_person_id' } });

    for (const [report, state, message] of [
      [monitoring.report.id, applications(), insightRefusals.monitoringOnly],
      [archived.report.id, applications(), insightRefusals.archived],
      [unknownColumn.report.id, rowsOf({ id: randomUUID() }), serverRefusals.columnUnavailable],
      [unknownColumn.report.id, { status: 'off' } as const, serverRefusals.sourceOff],
      [
        unknownColumn.report.id,
        { status: 'unavailable' } as const,
        serverRefusals.sourceUnavailable,
      ],
      [unknownColumn.report.id, { status: 'closed' } as const, serverRefusals.sourceClosed],
    ] as const) {
      warehouse = state;
      const attempt = call(t, 'runReport', { params: { reportId: report } });
      await expect(attempt.run()).rejects.toThrow(message);
      expect(attempt.wrote.audit).toEqual([]);
    }
    expect(await runRows(t)).toEqual([]);
  });

  it('is read back without a figure, by the tenant that ran it alone', async () => {
    const t = await staff();
    warehouse = applications();
    const { result } = await run(t, {});
    const { run: ran } = await result();
    const params = { runId: ran.id };

    expect(await call(t, 'getReportRun', { params }).run()).toEqual({
      id: ran.id,
      reportId: expect.any(String) as string,
      reportVersion: 1,
      kind: 'warehouse',
      outcome: 'shown',
      disclosureRuleVersion: null,
      ranAt: expect.any(String) as string,
      ranByMembershipId: t.member,
    });
    for (const [who, name, runId] of [
      [t, 'getMonitoringReportRun', ran.id],
      [b, 'getReportRun', ran.id],
      [t, 'getReportRun', randomUUID()],
    ] as const) {
      await expect(call(who, name, { params: { runId } }).run()).rejects.toMatchObject({
        status: 404,
      });
    }
    const outside = call(b, 'runReport', { params: { reportId: randomUUID() } });
    tablesAsked.length = 0;
    await expect(outside.run()).rejects.toMatchObject({ status: 404 });
    expect(tablesAsked).toEqual([]);
  });
});

describe('dashboards', () => {
  const report = async (who: Staff, groupBy: object = {}) => {
    const body = { ...warehouseBody(), groupBy } as ReportDefinitionInput;
    return (await made(who, body)).report.id;
  };
  const save = (who: Staff, tiles: object[], dashboardId?: string) => {
    const body = { name: 'Board', description: null, sharedWith: 'owner', teamId: null, tiles };
    return dashboardId === undefined
      ? (call(who, 'createDashboard', { body }).run() as Promise<Dashboard>)
      : (call(who, 'updateDashboard', {
          params: { dashboardId },
          body,
        }).run() as Promise<Dashboard>);
  };

  it('keep a headline figure’s target to the penny, and refuse a report drawn as it cannot be', async () => {
    const t = await staff();
    const [total, byStatus] = [
      await report(t),
      await report(t, { [randomUUID()]: 'status', [randomUUID()]: 'outcome' }),
    ];
    const target = { value: 1250.55, better: 'higher', within: 10 };
    const saved = await save(t, [
      { reportId: total, chart: 'figure', target },
      { reportId: byStatus, chart: 'heat', target: null },
    ]);
    expect(saved.tiles).toMatchObject([
      { chart: 'figure', target },
      { chart: 'heat', target: null },
    ]);

    const wrong = { status: 400, message: insightRefusals.tileChart };
    await expect(save(t, [{ reportId: total, chart: 'bar', target: null }])).rejects.toMatchObject(
      wrong,
    );
    await expect(
      save(t, [{ reportId: byStatus, chart: 'figure', target: null }]),
    ).rejects.toMatchObject(wrong);

    // Once its report's groups change, a tile already there may stay, but may not be put there anew.
    const before = (await call(t, 'getReportDefinition', {
      params: { reportId: total },
    }).run()) as {
      name: string;
    };
    await call(t, 'updateReportDefinition', {
      params: { reportId: total },
      body: {
        ...warehouseBody(),
        name: before.name,
        groupBy: { [randomUUID()]: 'status', [randomUUID()]: 'outcome' },
      },
    }).run();
    const kept = await save(
      t,
      [
        { reportId: total, chart: 'figure', target: null },
        { reportId: byStatus, chart: 'table', target: null },
      ],
      saved.id,
    );
    expect(kept.tiles).toMatchObject([{ chart: 'figure', target: null }, { chart: 'table' }]);
    await expect(
      save(t, [{ reportId: total, chart: 'figure', target: null }]),
    ).rejects.toMatchObject(wrong);
  });
});

describe('ready-made dashboards', () => {
  const open = (who: Staff, tool: ModuleId) =>
    call(who, 'openReadyMadeDashboard', { body: { tool } });

  it('are listed for the tools that are on, and open with every figure and an audit event', async () => {
    const t = await staff();
    const list = (await call(t, 'listReadyMadeDashboards').run()) as ReadyMadeList;
    expect(list.dashboards.map(({ tool }) => tool)).toEqual([
      'grants',
      'party',
      'governance',
      'passport',
    ]);

    const today = todayIn('Europe/London');
    warehouse = { status: 'unavailable' };
    otherTables = {
      governance_risk: rowsOf(
        { likelihood: 2, impact: 5, category: 'People', closed_on: null, next_review_on: today },
        {
          likelihood: 4,
          impact: 3,
          category: 'Money',
          closed_on: null,
          next_review_on: addDays(today, -1),
        },
        { likelihood: 1, impact: 1, category: 'Money', closed_on: today, next_review_on: null },
      ),
    };
    tablesAsked.length = 0;
    const { run, wrote } = open(t, 'governance');
    const opened = readyMadeDashboardSchema.parse(await run());
    otherTables = {};
    const rowsNamed = (name: string) =>
      opened.tiles.find(({ report }) => report.name === name)?.figures?.rows;
    expect(rowsNamed('Open risks')).toEqual([[2]]);
    expect(rowsNamed('Risk reviews past their date')).toEqual([[1]]);
    expect(rowsNamed('Open risks, likelihood against impact')).toEqual([
      [2, 5, 1],
      [4, 3, 1],
    ]);
    // A table that cannot be read leaves its own tiles empty and the rest as they are.
    expect(
      opened.tiles.find(({ report }) => report.name === 'Policies to review')?.figures,
    ).toBeNull();
    // Each table is read once, however many tiles ask for it.
    expect(tablesAsked.filter((table) => table === 'governance_risk')).toHaveLength(1);
    expect(wrote.audit).toEqual([{ action: 'insight.ready_made.opened', entityId: t.member }]);
  });

  it('are missing for a tool that is off, and for one with nothing to report', async () => {
    const t = await staff();
    for (const tool of ['fundraising', 'insight'] as const) {
      await expect(open(t, tool).run()).rejects.toMatchObject({ status: 404 });
      await expect(
        call(t, 'copyReadyMadeDashboard', { body: { tool } }).run(),
      ).rejects.toMatchObject({ status: 404 });
    }
  });

  it('show each reader the tiles their own role opens', async () => {
    const t = await staff();
    const analyst: Staff = { ...t, roles: ['analyst'] };
    const list = (await call(analyst, 'listReadyMadeDashboards').run()) as ReadyMadeList;
    // An analyst has no way into organisations and people unless an administrator gives them one.
    expect(list.dashboards.map(({ tool }) => tool)).toEqual(['grants', 'governance']);
    await expect(open(analyst, 'party').run()).rejects.toMatchObject({ status: 404 });
    await expect(
      call(analyst, 'copyReadyMadeDashboard', { body: { tool: 'party' } }).run(),
    ).rejects.toMatchObject({ status: 404 });

    // One who only asks organisations for their profiles sees the tiles about asking, and no others.
    warehouse = { status: 'unavailable' };
    const officer: Staff = { ...t, roles: ['due_diligence_officer'] };
    const tiles = async (who: Staff) =>
      readyMadeDashboardSchema
        .parse(await open(who, 'passport').run())
        .tiles.map(({ report }) => report.source);
    expect(new Set(await tiles(officer))).toEqual(new Set(['passport_request']));
    expect((await tiles(t)).length).toBeGreaterThan((await tiles(officer)).length);
  });

  it('are copied into reports and a dashboard the member owns, and again under free names', async () => {
    const t = await staff();
    const copy = async () => {
      const { run, wrote } = call(t, 'copyReadyMadeDashboard', { body: { tool: 'party' } });
      return { copied: (await run()) as Dashboard, wrote };
    };
    const { copied, wrote } = await copy();
    expect(copied).toMatchObject({
      name: 'Organisations and people',
      sharedWith: 'owner',
      mine: true,
    });
    expect(copied.tiles.map(({ reportName, chart }) => [reportName, chart])).toEqual([
      ['Organisations and people: Active organisations', 'figure'],
      ['Organisations and people: Organisations added', 'figure'],
      ['Organisations and people: Register numbers not checked', 'figure'],
      ['Organisations and people: Organisations added each month', 'bar'],
      ['Organisations and people: Active organisations by legal form', 'bar'],
    ]);
    expect(wrote.audit.map(({ action }) => action)).toEqual([
      ...copied.tiles.map(() => 'insight.report_definition.created'),
      'insight.dashboard.created',
    ]);
    const again = await copy();
    expect(again.copied.tiles[0]?.reportName).toBe(
      'Organisations and people: Active organisations (2)',
    );
  });
});

describe('the values a filter can choose from', () => {
  const values = (source: string, column: string) =>
    call(a, 'listColumnValues', { query: { source, column } }).run() as Promise<ColumnValues>;

  it('are what the column holds, or the names of the records, once each and in order', async () => {
    const [arts, sport, gone] = [randomUUID(), randomUUID(), randomUUID()];
    warehouse = rowsOf(
      { currency: 'GBP', programme_id: sport },
      { currency: 'EUR', programme_id: arts },
      { currency: 'GBP', programme_id: gone },
      { currency: null, programme_id: null },
    );
    otherTables = {
      programme: rowsOf({ id: arts, title: 'Arts' }, { id: sport, title: 'Sport' }),
    };
    expect(await values('commitment', 'currency')).toEqual({
      values: [
        { value: 'EUR', label: null },
        { value: 'GBP', label: null },
      ],
      more: false,
    });
    expect((await values('commitment', 'programme_id')).values).toEqual([
      { value: arts, label: 'Arts' },
      { value: sport, label: 'Sport' },
    ]);
    otherTables = {};
  });

  it('are refused for an amount, a date, an id with no name and a column that is not there', async () => {
    for (const column of ['amount_minor', 'committed_on', 'id', 'missing', '__proto__']) {
      await expect(values('commitment', column)).rejects.toMatchObject({ status: 404 });
    }
    warehouse = { status: 'off' };
    await expect(values('commitment', 'currency')).rejects.toMatchObject({ status: 409 });
  });
});

describe('the run log', () => {
  const options = (...counts: number[]): MonitoringCounts => ({
    status: 'counted',
    rounds: [
      {
        roundId: round,
        responses: counts.reduce((total, n) => total + n, 0),
        ...unsplit,
        questions: [
          {
            fieldId: 'f_group',
            options: counts.map((count, index) => ({ value: `marker_${index}`, count, cells: [] })),
          },
        ],
      },
    ],
  });

  const monitor = async (who: Staff, counts: MonitoringCounts, reportId?: string) => {
    answer = counts;
    const id = reportId ?? (await made(who)).report.id;
    const attempt = call(who, 'runMonitoringReport', { params: { reportId: id } });
    return { id, ...attempt, result: () => attempt.run() as Promise<{ runId: string }> };
  };

  it('keeps the table it showed, with its rounds and responses and no small count', async () => {
    const t = await staff();
    const first = await monitor(t, options(40, 3, 17));
    const response = await first.result();

    const [stored] = await runRows(t);
    expect(stored).toMatchObject({
      id: response.runId,
      report_id: first.id,
      kind: 'monitoring',
      outcome: 'shown',
      disclosure_rule_version: null,
      question: 'f_group',
      breakdown: null,
      filter_field: 'round',
      filter_id: round,
      round_ids: [round],
      population: 60,
    });
    const text = JSON.stringify(await runRows(t)) + JSON.stringify(first.wrote);
    expect(text).not.toMatch(/"count":(3|17)\b/);
    expect(text).toContain('"count":40');
    expect(
      await call(t, 'getMonitoringReportRun', { params: { runId: response.runId } }).run(),
    ).toMatchObject({ outcome: 'shown', kind: 'monitoring', ranByMembershipId: t.member });
  });

  it('keeps a table withheld as a run with no table', async () => {
    const t = await staff();
    const withheld = await monitor(t, options(8, 5));
    await withheld.result();

    expect(await runRows(t)).toMatchObject([
      {
        outcome: 'withheld',
        shown_table: null,
        population: null,
        round_ids: null,
        question: 'f_group',
      },
    ]);
  });

  it('refuses a run that, set against an earlier one, would show a small group, and keeps the refusal', async () => {
    const t = await staff();
    const first = await monitor(t, options(40, 30));
    await first.result();

    // Five more responses: five people in a cell, and in the whole.
    const second = await monitor(t, options(45, 30), first.id);
    const response = (await second.result()) as unknown as { result: object };
    expect(response.result).toEqual({ status: 'withheld' });
    expect(second.after).toHaveLength(1);
    const refused = await (second.after[0] as () => Promise<void>)().catch(
      (error: unknown) => error,
    );
    expect((refused as Error).message).toBe(insightRefusals.monitoringRefused);
    expect((refused as Error).message).not.toMatch(/\d/);
    expect(second.wrote.audit).toEqual([
      {
        action: 'insight.monitoring_report.refused',
        entityId: first.id,
        changes: {
          'insight.report_definition.version': { after: 1 },
          'insight.disclosure_rule.version': { after: null },
        },
      },
    ]);
    expect((await runRows(t)).map((row) => row.outcome)).toEqual(['shown', 'refused']);
    expect((await runRows(t))[1]).toMatchObject({ shown_table: null, population: null });
    expect(JSON.stringify(second.wrote)).not.toMatch(/marker_/);

    // A repeat of the first figures shows nothing new, and a wide step is far from every cell.
    for (const counts of [options(40, 30), options(40, 55)]) {
      const again = await monitor(t, counts, first.id);
      await again.result();
      expect(again.after).toEqual([]);
    }
    expect((await runRows(t)).map((row) => row.outcome)).toEqual([
      'shown',
      'refused',
      'shown',
      'shown',
    ]);
  });

  it('refuses a cell that moved by a few people even when the whole moved by many', async () => {
    const t = await staff();
    const first = await monitor(t, options(40, 30));
    await first.result();

    const second = await monitor(t, options(60, 35), first.id);
    await second.result();

    expect(second.after).toHaveLength(1);
    expect((await runRows(t)).map((row) => row.outcome)).toEqual(['shown', 'refused']);
  });

  it('compares only the tenant’s own runs, of the same question and round', async () => {
    const t = await staff();
    const other = await staff();
    const first = await monitor(t, options(40, 30));
    await first.result();

    const elsewhere = await monitor(other, options(45, 30));
    await elsewhere.result();
    const another = await monitor(t, options(45, 30));
    await another.result();

    expect(elsewhere.after).toEqual([]);
    expect(another.after).toHaveLength(1);
    expect((await runRows(other)).map((row) => row.outcome)).toEqual(['shown']);
  });
});

describe('a monitoring breakdown', () => {
  const [applied, panel, board] = [randomUUID(), randomUUID(), randomUUID()];

  /** A round everyone has heard about: people by option, one figure to each group. */
  const settled = (
    groups: readonly (readonly [stageId: string, outcome: string])[],
    ...rows: number[][]
  ): MonitoringCounts => ({
    status: 'counted',
    rounds: [
      {
        roundId: round,
        responses: rows.flat().reduce((total, n) => total + n, 0),
        settled: true,
        stages: [
          { id: applied, name: 'Applied' },
          { id: panel, name: 'Panel' },
          { id: board, name: 'Board' },
        ],
        groups: groups.map(([stageId, outcome]) => ({ stageId, outcome })),
        questions: [
          {
            fieldId: 'f_group',
            options: rows.map((cells, index) => ({
              value: `marker_${index}`,
              count: cells.reduce((total, n) => total + n, 0),
              cells,
            })),
          },
        ],
      },
    ],
  });
  const usual = [
    [applied, 'declined'],
    [panel, 'declined'],
    [board, 'accepted'],
  ] as const;

  type Report = ReturnType<typeof monitoringReportSchema.parse>;
  const report = async (who: Staff, breakdown: string | null) =>
    (
      await made(
        who,
        monitoringBody(breakdown === null ? {} : { groupBy: { [randomUUID()]: breakdown } }),
      )
    ).report.id;
  const run = async (
    who: Staff,
    reportId: string,
    counts: MonitoringCounts,
    name: 'runMonitoringReport' | 'downloadMonitoringReport' = 'runMonitoringReport',
  ) => {
    answer = counts;
    const attempt = call(who, name, { params: { reportId } });
    return { ...attempt, response: (await attempt.run()) as Report };
  };
  const table = ({ result }: Report) => {
    if (result.status === 'withheld') throw new Error('The table was withheld.');
    return result.table;
  };

  it('shows each answer by outcome, and by the furthest stage reached with its name', async () => {
    const t = await staff();
    const counts = settled(usual, [30, 25, 40], [22, 31, 20]);

    const byOutcome = await run(t, await report(t, 'outcome'), counts);
    expect(monitoringReportSchema.safeParse(byOutcome.response).success).toBe(true);
    expect(byOutcome.response.columnNames).toEqual([]);
    expect(table(byOutcome.response)).toEqual({
      columns: ['accepted', 'declined'],
      rows: [
        {
          option: 'marker_0',
          cells: [shown(40), shown(55)],
          total: shown(95),
        },
        {
          option: 'marker_1',
          cells: [shown(20), shown(53)],
          total: shown(73),
        },
      ],
      totals: { cells: [shown(60), shown(108)], total: shown(168) },
    });

    const byStage = await run(t, await report(t, 'stage_reached'), counts);
    expect(monitoringReportSchema.safeParse(byStage.response).success).toBe(true);
    expect(table(byStage.response).columns).toEqual([applied, panel, board]);
    expect(byStage.response.columnNames).toEqual([
      { code: applied, name: 'Applied' },
      { code: panel, name: 'Panel' },
      { code: board, name: 'Board' },
    ]);
    expect(byStage.after).toEqual([]);
  });

  it('puts small outcomes together, and joins a small stage to the next', async () => {
    const t = await staff();
    const counts = settled(
      [
        [applied, 'withdrawn'],
        [panel, 'waitlisted'],
        [panel, 'declined'],
        [board, 'accepted'],
      ],
      [6, 9, 40, 30],
      [5, 8, 35, 25],
    );
    const byOutcome = await run(t, await report(t, 'outcome'), counts);
    expect(table(byOutcome.response).columns).toEqual(['accepted', 'declined', 'other_outcomes']);
    const byStage = await run(t, await report(t, 'stage_reached'), counts);
    expect(table(byStage.response).columns).toEqual([applied, board]);
    expect(byStage.response.columnNames).toEqual([
      { code: applied, name: 'Applied to Panel' },
      { code: board, name: 'Board' },
    ]);
    expect(JSON.stringify([byOutcome.response, byStage.response])).not.toMatch(
      /"count":(5|6|8|9)\b/,
    );
  });

  it('hides a small group in every table of the question, whichever is run first', async () => {
    // Four people of one group reached the panel and were declined there.
    const counts = settled(usual, [30, 25, 40], [22, 4, 20], [28, 33, 26]);
    for (const order of [
      [null, 'outcome', 'stage_reached'],
      ['stage_reached', 'outcome', null],
      ['outcome', null, 'stage_reached'],
    ]) {
      const t = await staff();
      const seen: string[] = [];
      for (const breakdown of order) {
        const { response, after } = await run(t, await report(t, breakdown), counts);
        expect(after).toEqual([]);
        seen.push(JSON.stringify(response));
      }
      expect(seen.join()).not.toMatch(/"count":4\b/);
      // The outcome table would give 26 declined, less 22 of them at the first stage.
      const both = seen.join().includes('"count":26,') && seen.join().includes('"count":22');
      expect(both && seen.join().includes('"count":46')).toBe(false);
    }
  });

  it('refuses a breakdown that, set against one already shown, would point at the people who moved', async () => {
    const t = await staff();
    const outcome = await report(t, 'outcome');
    await run(t, outcome, settled(usual, [30, 25, 40], [22, 31, 20]));

    // Three people of the first group were declined and are now awarded; nobody joined or left.
    const moved = settled(usual, [30, 22, 43], [22, 31, 20]);
    for (const reportId of [outcome, await report(t, 'stage_reached')]) {
      const second = await run(t, reportId, moved);
      expect(second.response.result).toEqual({ status: 'withheld' });
      expect(second.response.columnNames).toEqual([]);
      expect(second.after).toHaveLength(1);
      expect(second.wrote.audit).toMatchObject([{ action: 'insight.monitoring_report.refused' }]);
    }
    expect((await runRows(t)).map((row) => row.outcome)).toEqual(['shown', 'refused', 'refused']);
  });

  it('is taken as a file through the same rules, in the tenant’s words, and recorded', async () => {
    const t = await staff();
    const outcome = await report(t, 'outcome');
    const counts = settled(usual, [30, 25, 40], [22, 31, 4], [28, 33, 26]);
    const { response, wrote } = await run(t, outcome, counts, 'downloadMonitoringReport');
    const file = response as unknown as { filename: string; csv: string };

    expect(file.filename).toMatch(/^ethnic-group-[a-z0-9-]+\.csv$/);
    expect(file.csv).toContain('Funded');
    expect(file.csv).toContain('Hidden');
    expect(file.csv).toContain('All answers');
    expect(file.csv).not.toMatch(/(^|,)"?4"?(,|\r?$)/m);
    expect(wrote.audit).toMatchObject([{ action: 'insight.monitoring_report.downloaded' }]);
    expect(await runRows(t)).toMatchObject([{ outcome: 'shown', breakdown: 'outcome' }]);

    const tooFew = await run(t, outcome, settled(usual, [3, 2, 4]), 'downloadMonitoringReport');
    expect((tooFew.response as unknown as { csv: null }).csv).toBeNull();
  });
});
