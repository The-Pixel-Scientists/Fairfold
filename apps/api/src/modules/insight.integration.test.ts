// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The insight routes through the whole API against the test database, as
// app_api: sessions, the policy, row-level security, grants' own counts, the
// warehouse's rows, configuration versions and the audit log, for two tenants.
// The disclosure engine and the run log are tested with the module's handlers
// (modules/insight), where the counts can be set.

import { randomUUID } from 'node:crypto';
import { createDatabase, withTenant } from '@pixel-scientists/db';
import { scanReportSchedules, sendReportEmail } from '@pixel-scientists/insight/server';

import { insightRefusals } from '@pixel-scientists/insight/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { teamMemberRow, teamRow } from '../../../../packages/db/test/teams/fixtures.ts';
import { addRound } from '../../../../packages/db/test/grants/fixtures.ts';
import {
  addMember as addTestMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { membersWith } from '../platform/members.ts';
import { consoleLink } from '../platform/members/contact.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type ProgrammeApi,
} from '../../test/programme-api.ts';
import {
  addMember,
  events,
  versions as allConfigVersions,
  type Member,
} from '../../test/settings-api.ts';
import { expectOlderCopyRefused, sending } from '../../test/older-copy.ts';
import { expectLooksMissing } from '../../test/support.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const REPORTS = '/console/reports';

interface Report {
  id: string;
  kind: string;
  version: number;
  archivedAt: string | null;
}

interface Run {
  id: string;
  outcome: string;
  kind: string;
  ranByMembershipId: string;
}

let t: ProgrammeApi;
let tenantOff: Awaited<ReturnType<typeof createTestTenant>>;
let analystA: Member;
let analystB: Member;
let analystOff: Member;

beforeAll(async () => {
  t = await startProgrammeApi('41420');
  await switchModule(t.tenantA, 'insight');
  await switchModule(t.tenantB, 'insight');
  tenantOff = await createTestTenant();
  [analystA, analystB, analystOff] = await Promise.all([
    addMember(t.tenantA, 'console', 'analyst'),
    addMember(t.tenantB, 'console', 'analyst'),
    addMember(tenantOff, 'console', 'analyst'),
  ]);
}, 60_000);

afterAll(async () => {
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = analystA) =>
  t.send(member, method, url, body);

const warehouseReport = (change: object = {}) => ({
  kind: 'warehouse',
  name: `Programmes ${randomUUID()}`,
  description: null,
  source: 'programme',
  measures: { [randomUUID()]: 'count' },
  groupBy: { [randomUUID()]: 'status' },
  filters: {},
  ...change,
});

const monitoringReport = (change: object = {}) => ({
  kind: 'monitoring',
  name: `Ethnic group ${randomUUID()}`,
  description: null,
  source: 'f_group',
  groupBy: {},
  filters: { [randomUUID()]: { field: 'round', operator: 'eq', value: randomUUID() } },
  ...change,
});

const aReport = (body: object = warehouseReport(), member: Member = analystA) =>
  answer<Report>(send('POST', REPORTS, body, member), 201);

const counts = () =>
  rowsOf<Record<string, number>>(
    t.tenantA,
    `SELECT (SELECT count(*) FROM insight.report_definition)::int AS reports,
            (SELECT count(*) FROM insight.report_run)::int AS runs,
            (SELECT count(*) FROM insight.disclosure_rule)::int AS rules,
            (SELECT count(*) FROM app.config_version)::int AS configs,
            (SELECT count(*) FROM app.audit_event WHERE action LIKE 'insight.%')::int AS events`,
  );

/** Every route that has a handler, with a valid request for the ids given. */
function everyRoute(reportId: string, runId: string): [Method, string, unknown][] {
  return [
    ['GET', REPORTS, undefined],
    ['POST', REPORTS, warehouseReport()],
    ['GET', `${REPORTS}/${reportId}`, undefined],
    ['PUT', `${REPORTS}/${reportId}`, warehouseReport()],
    ['POST', `${REPORTS}/${reportId}/archive`, undefined],
    ['POST', `${REPORTS}/${reportId}/runs`, undefined],
    ['GET', `/console/report-runs/${runId}`, undefined],
    ['POST', `${REPORTS}/${reportId}/monitoring-runs`, undefined],
    ['POST', `${REPORTS}/${reportId}/monitoring-downloads`, undefined],
    ['GET', `/console/monitoring-report-runs/${runId}`, undefined],
    ['GET', '/console/monitoring-rounds', undefined],
    ['GET', '/console/publication-runs', undefined],
    ['GET', `/console/publication-runs/${runId}`, undefined],
    ['POST', `/console/publication-runs/${runId}/mark-submitted`, undefined],
    ['GET', `/console/publication-runs/${runId}/download`, undefined],
    ['GET', '/console/disclosure-rule', undefined],
    ['PUT', '/console/disclosure-rule', { threshold: 12, minimumGroup: 25 }],
    ['GET', '/console/data-contracts', undefined],
  ];
}

describe('who may use the insight routes', () => {
  it('refuse a reviewer, an applicant and a signed-out caller on every route, and change nothing', async () => {
    const report = await aReport();
    const before = await counts();
    const routes = everyRoute(report.id, randomUUID());
    expect(routes).toHaveLength(18);

    for (const [method, url, body] of routes) {
      for (const [who, member] of [
        ['a reviewer', t.reviewerA],
        ['an applicant', t.applicantA],
      ] as const) {
        const response = await send(method, url, body, member);
        expect(response.statusCode, `${method} ${url} as ${who}`).toBe(403);
      }
      const inPortal = await t.send(analystA, method, url, body, 'portal');
      expect(inPortal.statusCode, `${method} ${url} in the portal`).toBe(403);
      const signedOut = await t.send(undefined, method, url, body);
      expect(signedOut.statusCode, `${method} ${url} signed out`).toBe(401);
    }
    expect(await counts()).toEqual(before);
  });

  it('keep each permission to its own role', async () => {
    const report = await aReport();
    const monitoring = await aReport(monitoringReport());
    const before = await counts();
    const [get, make, run, monitor, rule] = [
      [`${REPORTS}/${report.id}`, 'GET'],
      [REPORTS, 'POST', warehouseReport()],
      [`${REPORTS}/${report.id}/runs`, 'POST'],
      [`${REPORTS}/${monitoring.id}/monitoring-runs`, 'POST'],
      ['/console/disclosure-rule', 'GET'],
    ] as const;

    // A programme manager reads and runs reports, and nothing that changes or discloses.
    const manager = t.managerA;
    expect((await send(get[1], get[0], undefined, manager)).statusCode).toBe(200);
    expect((await send(run[1], run[0], undefined, manager)).statusCode).toBe(200);
    for (const [url, method, body] of [make, monitor, rule]) {
      const response = await send(method, url, body, manager);
      expect(response.statusCode, `${method} ${url}`).toBe(403);
    }
    // An administrator sets the rule and cannot run a monitoring report.
    expect((await send('GET', rule[0], undefined, t.adminA)).statusCode).toBe(200);
    expect((await send('POST', monitor[0], undefined, t.adminA)).statusCode).toBe(403);
    // An analyst cannot read or change the rule.
    expect((await send('GET', rule[0])).statusCode).toBe(403);
    const [after] = await counts();
    expect(after).toMatchObject({ reports: before[0]?.['reports'], rules: before[0]?.['rules'] });
  });

  it('answer 404 on every route while insight is off, and keep the rows', async () => {
    for (const [method, url, body] of everyRoute(randomUUID(), randomUUID())) {
      const response = url.endsWith('/disclosure-rule')
        ? await t.send(
            await addMember(tenantOff, 'console', 'tenant_admin'),
            method,
            url,
            body,
            'console',
            new Date(),
          )
        : await send(method, url, body, analystOff);
      expect(response.statusCode, `${method} ${url}`).toBe(404);
    }
    expect(
      await rowsOf(tenantOff, 'SELECT count(*)::int AS n FROM insight.report_definition'),
    ).toEqual([{ n: 0 }]);
  });
});

describe('another tenant’s reports', () => {
  it('read as missing on every route that takes an id, and nothing of theirs changes', async () => {
    const report = await aReport();
    const ran = await answer<{ run: Run }>(send('POST', `${REPORTS}/${report.id}/runs`));
    const monitoring = await aReport(monitoringReport());
    const monitored = await answer<{ runId: string }>(
      send('POST', `${REPORTS}/${monitoring.id}/monitoring-runs`),
    );
    const before = await counts();
    const real = [
      ...everyRoute(report.id, ran.run.id),
      ['GET', `/console/monitoring-report-runs/${monitored.runId}`, undefined] as const,
    ];
    const absent = [
      ...everyRoute(randomUUID(), randomUUID()),
      ['GET', `/console/monitoring-report-runs/${randomUUID()}`, undefined] as const,
    ];

    let withId = 0;
    for (const [index, [method, url, body]] of real.entries()) {
      if (
        !/\/(reports|report-runs|monitoring-report-runs|publication-runs)\/[0-9a-f-]{36}/.test(url)
      ) {
        continue;
      }
      withId += 1;
      const outside = await send(method, url, body, analystB);
      const missing = await send(method, absent[index]?.[1] ?? '', absent[index]?.[2], analystB);
      expect(outside.statusCode, `${method} ${url}`).toBe(404);
      expectLooksMissing(outside, missing);
    }
    expect(withId).toBe(12);
    const listed = await answer<{ reports: unknown[] }>(send('GET', REPORTS, undefined, analystB));
    expect(listed.reports).toEqual([]);
    expect(await counts()).toEqual(before);
  });

  it('keep their own disclosure rule', async () => {
    const stepUp = (member: Member) =>
      t.send(
        member,
        'PUT',
        '/console/disclosure-rule',
        { threshold: 15, minimumGroup: 40 },
        'console',
        new Date(),
      );
    const adminB = await addMember(t.tenantB, 'console', 'tenant_admin');

    expect((await stepUp(adminB)).statusCode).toBe(200);

    const mine = await answer<{ version: number | null; threshold: number }>(
      send('GET', '/console/disclosure-rule', undefined, t.adminA),
    );
    expect(mine.threshold).toBe(10);
  });
});

describe('a report', () => {
  it('is made with a configuration version and an audit event, and a replay makes nothing more', async () => {
    const key = randomUUID();
    const body = warehouseReport({ name: 'Private report name' });
    const post = () => t.send(analystA, 'POST', REPORTS, body, 'console', null, key);

    const first = await post();
    const replay = await post();

    expect(first.statusCode).toBe(201);
    expect(replay.statusCode).toBe(201);
    const { id } = first.json<Report>();
    expect(replay.json<Report>().id).toBe(id);
    const stored = (await allConfigVersions(t.tenantA, 'insight.report_definition')).filter(
      (row) => row.entity_id === id,
    );
    expect(stored).toHaveLength(1);
    const created = (await events(t.tenantA, 'insight.report_definition.created')).filter(
      (event) => event.entity_id === id,
    );
    expect(created).toMatchObject([{ actor_id: analystA.membershipId }]);
  });

  it('is run from the warehouse, and is read back without its figures', async () => {
    await t.aProgramme();
    await t.aProgramme({ title: 'Second fund' });
    const report = await aReport();

    const result = await answer<{
      run: Run;
      columns: { role: string }[];
      rows: unknown[][];
      truncated: boolean;
    }>(send('POST', `${REPORTS}/${report.id}/runs`));

    expect(result.columns.map(({ role }) => role)).toEqual(['group', 'measure']);
    expect(result.rows).toEqual([['draft', expect.any(Number)]]);
    expect(result.rows[0]?.[1]).toBeGreaterThanOrEqual(2);
    expect(result.run).toMatchObject({ kind: 'warehouse', outcome: 'shown' });

    const read = await answer<Run>(send('GET', `/console/report-runs/${result.run.id}`));
    expect(read).toMatchObject({ id: result.run.id, ranByMembershipId: analystA.membershipId });
    expect(JSON.stringify(read)).not.toMatch(/draft/);
    const stored = await rowsOf<{ shown_table: unknown; population: unknown }>(
      t.tenantA,
      'SELECT shown_table, population FROM insight.report_run WHERE id = $1',
      [result.run.id],
    );
    expect(stored).toEqual([{ shown_table: null, population: null }]);
    const audited = (await events(t.tenantA, 'insight.report.run')).filter(
      (event) => event.entity_id === report.id,
    );
    expect(audited).toMatchObject([{ actor_id: analystA.membershipId }]);
  });

  it('is not run once archived', async () => {
    const archived = await aReport();
    await answer(send('POST', `${REPORTS}/${archived.id}/archive`));

    const run = await send('POST', `${REPORTS}/${archived.id}/runs`);

    expect(run.statusCode).toBe(409);
    expect(run.json<{ detail: string }>().detail).toBe(insightRefusals.archived);
  });
});

describe('an equality monitoring report', () => {
  it('runs against grants with no closed round as a withheld table, kept as a run with no figure', async () => {
    const report = await aReport(monitoringReport());

    const response = await answer<{
      runId: string;
      result: { status: string };
      disclosureRule: { version: number | null };
    }>(send('POST', `${REPORTS}/${report.id}/monitoring-runs`));

    expect(response.result).toEqual({ status: 'withheld' });
    const read = await answer<Run>(
      send('GET', `/console/monitoring-report-runs/${response.runId}`),
    );
    expect(read).toMatchObject({ outcome: 'withheld', kind: 'monitoring' });
    expect(
      await rowsOf(
        t.tenantA,
        'SELECT shown_table, population, round_ids FROM insight.report_run WHERE id = $1',
        [response.runId],
      ),
    ).toEqual([{ shown_table: null, population: null, round_ids: null }]);
    const audited = (await events(t.tenantA, 'insight.monitoring_report.run')).filter(
      (event) => event.entity_id === report.id,
    );
    expect(audited).toHaveLength(1);
    expect(JSON.stringify(audited)).not.toMatch(/f_group/);
    // A warehouse run is not a monitoring run, and the reverse.
    expect((await send('GET', `/console/report-runs/${response.runId}`)).statusCode).toBe(404);

    // The file is held to the same rules: a run and an event of its own, and nothing in it.
    const file = await answer<{ filename: string; csv: string | null }>(
      send('POST', `${REPORTS}/${report.id}/monitoring-downloads`),
    );
    expect(file).toEqual({ filename: expect.stringMatching(/\.csv$/) as string, csv: null });
    const taken = await events(t.tenantA, 'insight.monitoring_report.downloaded');
    expect(taken.filter((event) => event.entity_id === report.id)).toHaveLength(1);
  });

  it('counts one of the rounds that ask the questions, which the form lists by title', async () => {
    const empty = await answer<{ rounds: unknown[] }>(send('GET', '/console/monitoring-rounds'));
    expect(empty.rounds).toEqual([]);

    const round = await asMigratorIn(t.tenantA.id, async (client) => {
      const id = await addRound(client, t.tenantA);
      const form = await insertRow(client, 'grants.form_version', {
        tenant_id: t.tenantA.id,
        round_id: id,
        version: 1,
        definition: { sections: [] },
        status: 'published',
        published_at: new Date(),
        published_by: await addTestMember(client, t.tenantA),
      });
      await client.query('UPDATE grants.round SET monitoring_form_version_id = $2 WHERE id = $1', [
        id,
        form,
      ]);
      return id;
    });
    const listed = await answer<{ rounds: unknown[] }>(send('GET', '/console/monitoring-rounds'));
    expect(listed.rounds).toEqual([
      {
        id: round,
        title: 'Spring 2027',
        programmeTitle: 'Community Spaces Fund',
        closesAt: '2027-03-31T11:00:00.000Z',
      },
    ]);
    // A manager who reads reports sees the titles too; the other tenant sees none.
    expect(
      (await send('GET', '/console/monitoring-rounds', undefined, t.managerA)).statusCode,
    ).toBe(200);
    const other = await answer<{ rounds: unknown[] }>(
      send('GET', '/console/monitoring-rounds', undefined, analystB),
    );
    expect(other.rounds).toEqual([]);
  });

  it('is refused while grants is off, and is not run from the reports page', async () => {
    const report = await aReport(monitoringReport());
    await switchModule(t.tenantA, 'grants', false);
    try {
      const off = await send('POST', `${REPORTS}/${report.id}/monitoring-runs`);
      expect(off.statusCode).toBe(409);
    } finally {
      await switchModule(t.tenantA, 'grants');
    }
    const wrong = await send('POST', `${REPORTS}/${report.id}/runs`);
    expect(wrong.statusCode).toBe(409);
    expect(wrong.json<{ detail: string }>().detail).toBe(insightRefusals.monitoringOnly);
  });
});

describe('the disclosure rule', () => {
  it('is raised after step-up, with a configuration version and an audit event', async () => {
    const url = '/console/disclosure-rule';
    const body = { threshold: 12, minimumGroup: 25 };

    const noStepUp = await t.send(t.adminA, 'PUT', url, body);
    expect(noStepUp.statusCode).toBe(403);
    const raised = await answer<{ version: number; threshold: number }>(
      t.send(t.adminA, 'PUT', url, body, 'console', new Date()),
    );

    expect(raised).toMatchObject({ version: 1, threshold: 12 });
    expect(await events(t.tenantA, 'insight.disclosure_rule.changed')).toMatchObject([
      { actor_id: t.adminA.membershipId },
    ]);
    expect(await allConfigVersions(t.tenantA, 'insight.disclosure_rule')).toHaveLength(1);
  });
});

describe('the publication routes', () => {
  it('list nothing for a tenant with no runs, and read an unknown run as missing', async () => {
    const url = '/console/publication-runs';

    expect(await answer(send('GET', url))).toEqual({ runs: [] });
    expect((await send('GET', `${url}/${randomUUID()}`)).statusCode).toBe(404);
    expect((await send('POST', `${url}/${randomUUID()}/mark-submitted`)).statusCode).toBe(404);
  });
});

describe('the data contracts', () => {
  it('are listed for a member who reads reports, whatever the tenant holds', async () => {
    const list = await answer<{ contracts: unknown[] }>(send('GET', '/console/data-contracts'));
    expect(Array.isArray(list.contracts)).toBe(true);
  });
});

describe('a dashboard', () => {
  const DASHBOARDS = '/console/dashboards';

  interface Dashboard {
    id: string;
    name: string;
    sharedWith: string;
    teamId: string | null;
    teamName: string | null;
    mine: boolean;
    tiles: { reportId: string; reportName: string; chart: string; archived: boolean }[];
  }

  const dashboardBody = (change: object = {}) => ({
    name: `Board pack ${randomUUID()}`,
    description: 'Figures for the board.',
    sharedWith: 'owner',
    teamId: null,
    tiles: [],
    ...change,
  });

  /** A team of tenant A holding the members given. */
  const aTeam = (members: readonly Member[]) =>
    asMigratorIn(t.tenantA.id, async (client) => {
      const team = await insertRow(client, 'app.team', teamRow(t.tenantA, analystA.membershipId));
      for (const member of members) {
        await insertRow(
          client,
          'app.team_member',
          teamMemberRow(t.tenantA, team, member.membershipId, analystA.membershipId),
        );
      }
      return team;
    });

  const listed = async (member: Member) =>
    (
      await answer<{ dashboards: { id: string }[] }>(send('GET', DASHBOARDS, undefined, member))
    ).dashboards.map(({ id }) => id);

  it('is made of warehouse reports in order, read without figures, and audited', async () => {
    const [first, second] = await Promise.all([aReport(), aReport()]);
    const made = await answer<Dashboard>(
      send(
        'POST',
        DASHBOARDS,
        dashboardBody({
          tiles: [
            { reportId: second.id, chart: 'table' },
            { reportId: first.id, chart: 'bar' },
          ],
        }),
      ),
      201,
    );
    expect(made).toMatchObject({ sharedWith: 'owner', mine: true });
    expect(made.tiles.map(({ reportId, chart }) => [reportId, chart])).toEqual([
      [second.id, 'table'],
      [first.id, 'bar'],
    ]);
    expect(await events(t.tenantA, 'insight.dashboard.created')).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity_id: made.id })]),
    );

    const changed = await answer<Dashboard>(
      send(
        'PUT',
        `${DASHBOARDS}/${made.id}`,
        dashboardBody({ name: made.name, tiles: [{ reportId: first.id, chart: 'table' }] }),
      ),
    );
    expect(changed.tiles).toHaveLength(1);
    expect((await answer<Dashboard>(send('GET', `${DASHBOARDS}/${made.id}`))).tiles[0]?.chart).toBe(
      'table',
    );
  });

  it('refuses an equality monitoring report, an archived one and a team its maker is not in', async () => {
    const monitoring = await aReport(monitoringReport());
    const archived = await aReport();
    await answer(send('POST', `${REPORTS}/${archived.id}/archive`));
    for (const reportId of [monitoring.id, archived.id, randomUUID()]) {
      const refused = await answer<{ detail: string }>(
        send('POST', DASHBOARDS, dashboardBody({ tiles: [{ reportId, chart: 'bar' }] })),
        400,
      );
      expect(refused.detail).toBe(insightRefusals.tileReport);
    }
    const elsewhere = await aTeam([]);
    const refused = await answer<{ detail: string }>(
      send('POST', DASHBOARDS, dashboardBody({ sharedWith: 'team', teamId: elsewhere })),
      400,
    );
    expect(refused.detail).toBe(insightRefusals.notYourTeam);
  });

  it('is seen by its owner, its team or everyone, and changed only by its owner', async () => {
    const colleague = await addMember(t.tenantA, 'console', 'analyst');
    const outsider = await addMember(t.tenantA, 'console', 'analyst');
    const team = await aTeam([analystA, colleague]);
    const teams = await answer<{ teams: { id: string }[] }>(
      send('GET', '/console/dashboard-teams', undefined, colleague),
    );
    expect(teams.teams.map(({ id }) => id)).toContain(team);

    const own = await answer<Dashboard>(send('POST', DASHBOARDS, dashboardBody()), 201);
    const shared = await answer<Dashboard>(
      send('POST', DASHBOARDS, dashboardBody({ sharedWith: 'team', teamId: team })),
      201,
    );
    const everyone = await answer<Dashboard>(
      send('POST', DASHBOARDS, dashboardBody({ sharedWith: 'everyone' })),
      201,
    );
    expect(shared.teamName).not.toBeNull();

    const seenBy = async (member: Member) =>
      (await listed(member)).filter((id) => [own.id, shared.id, everyone.id].includes(id));
    expect((await seenBy(analystA)).sort()).toEqual([own.id, shared.id, everyone.id].sort());
    expect((await seenBy(colleague)).sort()).toEqual([shared.id, everyone.id].sort());
    expect(await seenBy(outsider)).toEqual([everyone.id]);
    expect((await send('GET', `${DASHBOARDS}/${own.id}`, undefined, colleague)).statusCode).toBe(
      404,
    );

    const read = await answer<Dashboard>(
      send('GET', `${DASHBOARDS}/${shared.id}`, undefined, colleague),
    );
    expect(read.mine).toBe(false);
    for (const [method, body] of [
      ['PUT', dashboardBody()],
      ['DELETE', undefined],
    ] as const) {
      const refused = await answer<{ detail: string }>(
        send(method, `${DASHBOARDS}/${shared.id}`, body, colleague),
        409,
      );
      expect(refused.detail).toBe(insightRefusals.notYourDashboard);
    }
    expect((await send('DELETE', `${DASHBOARDS}/${shared.id}`)).statusCode).toBe(204);
    expect(await listed(colleague)).not.toContain(shared.id);
  });

  it('reads as missing in another tenant, and a manager may only look', async () => {
    const made = await answer<Dashboard>(
      send('POST', DASHBOARDS, dashboardBody({ sharedWith: 'everyone' })),
      201,
    );
    for (const [method, body] of [
      ['GET', undefined],
      ['PUT', dashboardBody()],
      ['DELETE', undefined],
    ] as const) {
      const outside = await send(method, `${DASHBOARDS}/${made.id}`, body, analystB);
      const missing = await send(method, `${DASHBOARDS}/${randomUUID()}`, body, analystB);
      expect(outside.statusCode, method).toBe(404);
      expectLooksMissing(outside, missing);
    }
    expect(await listed(analystB)).not.toContain(made.id);
    expect((await send('GET', `${DASHBOARDS}/${made.id}`, undefined, t.managerA)).statusCode).toBe(
      200,
    );
    expect((await send('POST', DASHBOARDS, dashboardBody(), t.managerA)).statusCode).toBe(403);
  });
});

describe('a save from a copy somebody has changed since (ADR 0089)', () => {
  it('is refused for a dashboard, whose reports count as part of it, and keeps what it was', async () => {
    const report = await aReport();
    const board = (name: string, tiles: object[] = []) => ({
      name,
      description: null,
      sharedWith: 'owner',
      teamId: null,
      tiles,
    });
    const { id } = await answer<{ id: string }>(
      send('POST', '/console/dashboards', board('Synthetic board')),
      201,
    );
    await expectOlderCopyRefused(sending(t, analystA), {
      url: `/console/dashboards/${id}`,
      bodies: [
        board('Synthetic board', [{ reportId: report.id, chart: 'table' }]),
        board('Renamed board'),
      ],
    });
    const logged = (await events(t.tenantA, 'insight.dashboard.changed')).filter(
      ({ entity_id }) => entity_id === id,
    );
    expect(logged.at(-1)?.changes).toEqual({
      'insight.dashboard.name': { before: 'Synthetic board', after: 'Renamed board' },
      'insight.dashboard_tile.report_id': {
        before: [expect.stringMatching(/^Programmes .* \(table\)$/)],
        after: [],
      },
    });
    // To anybody else it is still not there.
    const other = await addMember(t.tenantA, 'console', 'analyst');
    const refused = await t.send(
      other,
      'PUT',
      `/console/dashboards/${id}`,
      board('Theirs'),
      'console',
      null,
      randomUUID(),
      { 'opened-at': '2026-01-01T00:00:00.000Z' },
    );
    expect(refused.statusCode).toBe(404);
  });

  it('is refused for the email of a report', async () => {
    const report = await aReport();
    const url = `${REPORTS}/${report.id}/schedule`;
    const weekly = (hour: number) => ({
      frequency: 'weekly',
      day: 1,
      hour,
      recipients: 'me',
      teamId: null,
      paused: false,
    });
    await answer(send('PUT', url, weekly(9)));
    await expectOlderCopyRefused<{ schedule: { updatedAt: string } }>(sending(t, analystA), {
      url,
      bodies: [weekly(10), weekly(11)],
      timeOf: ({ schedule }) => schedule.updatedAt,
    });
    expect(await events(t.tenantA, 'insight.report_schedule.saved')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          changes: { 'insight.report_schedule.hour': { before: 10, after: 11 } },
        }),
      ]),
    );
  });

  it('is refused for the disclosure rule', async () => {
    await expectOlderCopyRefused(sending(t, t.adminA, { recentAuthAt: new Date() }), {
      url: '/console/disclosure-rule',
      bodies: [
        { threshold: 13, minimumGroup: 25 },
        { threshold: 14, minimumGroup: 25 },
      ],
    });
  });
});

describe('a scheduled report', () => {
  const scheduleOf = (reportId: string) => `${REPORTS}/${reportId}/schedule`;

  interface State {
    timezone: string;
    schedule: null | {
      id: string;
      frequency: string;
      day: number;
      hour: number;
      recipients: string;
      teamId: string | null;
      paused: boolean;
      nextSendAt: string | null;
      lastSentAt: string | null;
    };
  }

  const weekly = (change: object = {}) => ({
    frequency: 'weekly',
    day: 1,
    hour: 9,
    recipients: 'me',
    teamId: null,
    paused: false,
    ...change,
  });

  const settings = databaseSettings('app_worker', 2);
  const worker = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    password: settings.password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-db-tests',
  });

  afterAll(async () => {
    await worker.destroy();
  });

  /** The scan in tenant A as the worker runs it, returning the email rows it queued. */
  const scan = async () => {
    const queued: string[] = [];
    await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      scanReportSchedules(trx, (_tx, id) => {
        queued.push(id);
        return Promise.resolve();
      }),
    );
    return queued;
  };

  /** Makes a schedule due now, as an hour passing would. */
  const due = (scheduleId: string) =>
    asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        "UPDATE insight.report_schedule SET next_send_at = now() - interval '1 minute' WHERE id = $1",
        [scheduleId],
      ),
    );

  it('is set, paused and removed by its member alone, and audited', async () => {
    const report = await aReport();
    const other = await addMember(t.tenantA, 'console', 'analyst');
    expect(await answer<State>(send('GET', scheduleOf(report.id)))).toMatchObject({
      schedule: null,
      timezone: expect.any(String) as string,
    });

    const set = await answer<State>(send('PUT', scheduleOf(report.id), weekly()));
    expect(set.schedule).toMatchObject({ frequency: 'weekly', day: 1, hour: 9, paused: false });
    expect(Date.parse(set.schedule?.nextSendAt ?? '')).toBeGreaterThan(Date.now());
    // Another member has their own, separately.
    expect(
      (await answer<State>(send('GET', scheduleOf(report.id), undefined, other))).schedule,
    ).toBe(null);
    expectLooksMissing(
      await send('GET', scheduleOf(report.id), undefined, analystB),
      await send('GET', scheduleOf(randomUUID())),
    );

    const paused = await answer<State>(
      send('PUT', scheduleOf(report.id), weekly({ paused: true })),
    );
    expect(paused.schedule).toMatchObject({ paused: true, nextSendAt: null });
    expect(await events(t.tenantA, 'insight.report_schedule.saved')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entity_id: set.schedule?.id,
          changes: {
            'insight.report_schedule.paused_at': {
              before: null,
              after: expect.any(String) as string,
            },
          },
        }),
      ]),
    );

    expect((await send('DELETE', scheduleOf(report.id))).statusCode).toBe(204);
    expect((await answer<State>(send('GET', scheduleOf(report.id)))).schedule).toBeNull();
    expect((await send('DELETE', scheduleOf(report.id))).statusCode).toBe(404);
    expect(await events(t.tenantA, 'insight.report_schedule.removed')).toEqual(
      expect.arrayContaining([expect.objectContaining({ entity_id: set.schedule?.id })]),
    );
  });

  it('refuses a monitoring report, an archived one, a team its member is not in and a weekday past Sunday', async () => {
    const monitoring = await aReport(monitoringReport());
    const archived = await aReport();
    await answer(send('POST', `${REPORTS}/${archived.id}/archive`));
    const report = await aReport();
    const team = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'app.team', teamRow(t.tenantA, analystA.membershipId)),
    );

    for (const id of [monitoring.id, archived.id]) {
      const refused = await send('PUT', scheduleOf(id), weekly());
      expect(refused.statusCode).toBe(409);
      expect(refused.json<{ detail: string }>().detail).toBe(insightRefusals.scheduleReport);
    }
    const notIn = await send(
      'PUT',
      scheduleOf(report.id),
      weekly({ recipients: 'team', teamId: team }),
    );
    expect(notIn.statusCode).toBe(400);
    expect(notIn.json<{ detail: string }>().detail).toBe(insightRefusals.notYourTeam);
    expect((await send('PUT', scheduleOf(report.id), weekly({ day: 9 }))).statusCode).toBe(400);
  });

  it('emails each member of its team once when due, then moves on, with a link and no figure', async () => {
    const report = await aReport();
    const colleague = await addMember(t.tenantA, 'console', 'analyst');
    const team = await asMigratorIn(t.tenantA.id, async (client) => {
      const made = await insertRow(client, 'app.team', teamRow(t.tenantA, analystA.membershipId));
      for (const member of [analystA, colleague]) {
        await insertRow(
          client,
          'app.team_member',
          teamMemberRow(t.tenantA, made, member.membershipId, analystA.membershipId),
        );
      }
      return made;
    });
    const { schedule } = await answer<State>(
      send('PUT', scheduleOf(report.id), weekly({ recipients: 'team', teamId: team })),
    );
    if (schedule === null) throw new Error('The schedule was not saved.');
    expect(await scan()).toEqual([]);

    await due(schedule.id);
    const queued = await scan();
    expect(queued).toHaveLength(2);
    // A second run in the same hour finds nothing due.
    expect(await scan()).toEqual([]);
    const after = await answer<State>(send('GET', scheduleOf(report.id)));
    expect(after.schedule?.lastSentAt).not.toBeNull();
    expect(Date.parse(after.schedule?.nextSendAt ?? '')).toBeGreaterThan(Date.now());

    const sent: { to: string; subject: string; text: string }[] = [];
    const sendOne = sendReportEmail({
      recipient: (_tx, membershipId) =>
        Promise.resolve(
          membershipId === colleague.membershipId
            ? null
            : { email: 'analyst@example.org', givenName: 'Ada' },
        ),
      send: (email) => {
        sent.push(email);
        return Promise.resolve({ sent: true });
      },
      transient: () => false,
      reportLink: (trx, reportId) =>
        consoleLink(trx, 'https://console.example.org', `/insight?view=report&id=${reportId}`),
    });
    const outcomes = await withTenant(worker, trustedTenantId(t.tenantA.id), async (trx) => [
      ...(await Promise.all(
        queued.map((id) => sendOne(trx, { reportEmailId: id, requestId: randomUUID() })),
      )),
    ]);
    expect(outcomes).toEqual(['done', 'done']);
    expect(sent).toHaveLength(1);
    // The worker can tell who may read reports, which it asks before sending to anyone.
    const readers = await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      membersWith(trx, 'insight.reports.read'),
    );
    expect(readers).toEqual(
      expect.arrayContaining([analystA.membershipId, colleague.membershipId]),
    );
    expect(sent[0]?.subject).toContain('Report ready');
    // The console's pages live under the funder's slug (#360).
    expect(sent[0]?.text).toContain(
      `https://console.example.org/${t.tenantA.slug}/insight?view=report&id=${report.id}`,
    );
    const rows = await rowsOf<{ status: string; outcome_code: string | null }>(
      t.tenantA,
      'SELECT status, outcome_code FROM insight.report_email WHERE schedule_id = $1 ORDER BY status',
      [schedule.id],
    );
    expect(rows).toEqual([
      { status: 'sent', outcome_code: null },
      { status: 'skipped', outcome_code: 'no_recipient' },
    ]);
    // A row already finished sends nothing more.
    await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      sendOne(trx, { reportEmailId: queued[0] ?? '', requestId: randomUUID() }),
    );
    expect(sent).toHaveLength(1);
  });

  it('sends nothing while whoever set it up is suspended, and starts again after (#1195)', async () => {
    const report = await aReport();
    const maker = await addMember(t.tenantA, 'console', 'analyst');
    const team = await asMigratorIn(t.tenantA.id, async (client) => {
      const made = await insertRow(client, 'app.team', teamRow(t.tenantA, analystA.membershipId));
      for (const member of [analystA, maker]) {
        await insertRow(
          client,
          'app.team_member',
          teamMemberRow(t.tenantA, made, member.membershipId, analystA.membershipId),
        );
      }
      return made;
    });
    const { schedule } = await answer<State>(
      send('PUT', scheduleOf(report.id), weekly({ recipients: 'team', teamId: team }), maker),
    );
    if (schedule === null) throw new Error('The schedule was not saved.');
    const standing = (status: string) =>
      asMigratorIn(t.tenantA.id, (client) =>
        client.query('UPDATE app.membership SET status = $2 WHERE id = $1', [
          maker.membershipId,
          status,
        ]),
      );
    const times = async () =>
      (
        await rowsOf<{ later: boolean; last_sent_at: Date | null }>(
          t.tenantA,
          'SELECT next_send_at > now() AS later, last_sent_at FROM insight.report_schedule WHERE id = $1',
          [schedule.id],
        )
      )[0];

    await standing('suspended');
    await due(schedule.id);
    expect(await scan()).toEqual([]);
    expect(await times()).toEqual({ later: true, last_sent_at: null });

    await standing('active');
    await due(schedule.id);
    expect(await scan()).toHaveLength(2);
    expect((await times())?.last_sent_at).not.toBeNull();
  });
});
