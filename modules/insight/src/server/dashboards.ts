// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saved dashboards (issue 192). A member sees a dashboard they made, one
// shared with everyone, or one shared with a team they are in now; any
// other reads as missing. Only its maker changes or removes it, and may
// share it only with a team they are in. Each tile names a warehouse report
// that is not archived when the dashboard is saved. Nothing here runs a
// report or holds a figure: the console runs each tile's report when the
// dashboard opens. Audit events name the dashboard and the fields changed.

import {
  chartsFor,
  insightRefusals,
  type Dashboard,
  type DashboardChart,
  type DashboardList,
  type DashboardSharing,
  type DashboardTeams,
  type Target,
} from '../contracts/index.ts';
import { insightDb, iso, type Args, type InsightDependencies, type Tx } from './context.ts';
import { inputOf, readDefinitionRow } from './definitions.ts';

/** The most dashboards one list holds, by name. */
const MAX_LISTED_DASHBOARDS = 500;

type TeamTables = {
  'app.team': { id: string; name: string; archived_at: Date | null };
  'app.team_member': { team_id: string; membership_id: string; removed_at: Date | null };
};

const db = (tx: Tx) => insightDb(tx).$extendTables<TeamTables>();

export interface DashboardBody {
  readonly name: string;
  readonly description: string | null;
  readonly sharedWith: DashboardSharing;
  readonly teamId: string | null;
  readonly tiles: readonly {
    readonly reportId: string;
    readonly chart: DashboardChart;
    readonly target: Target | null;
  }[];
}

/** An empty description is none. */
const tidy = (body: DashboardBody): DashboardBody => ({
  ...body,
  description: body.description === '' ? null : body.description,
});

export interface DashboardParams {
  readonly params: { readonly dashboardId: string };
}

/** The teams the member is in now, by id. */
async function teamsOf(tx: Tx, membershipId: string): Promise<Map<string, string>> {
  const rows = await db(tx)
    .selectFrom('app.team_member as m')
    .innerJoin('app.team as t', 't.id', 'm.team_id')
    .select(['t.id', 't.name'])
    .where('m.membership_id', '=', membershipId)
    .where('m.removed_at', 'is', null)
    .where('t.archived_at', 'is', null)
    .orderBy('t.name')
    .execute();
  return new Map(rows.map((row) => [row.id, row.name]));
}

const columns = [
  'id',
  'name',
  'description',
  'shared_with',
  'team_id',
  'created_by',
  'updated_at',
] as const;

/** The dashboards the member may see, by the rule above. */
function visible(tx: Tx, membershipId: string) {
  return db(tx)
    .selectFrom('insight.dashboard as d')
    .leftJoin('app.team as t', 't.id', 'd.team_id')
    .select(columns.map((column) => `d.${column}` as const))
    .select('t.name as team_name')
    .where((eb) =>
      eb.or([
        eb('d.created_by', '=', membershipId),
        eb('d.shared_with', '=', 'everyone'),
        eb.and([
          eb('d.shared_with', '=', 'team'),
          eb.exists(
            eb
              .selectFrom('app.team_member as m')
              .select('m.team_id')
              .whereRef('m.team_id', '=', 'd.team_id')
              .where('m.membership_id', '=', membershipId)
              .where('m.removed_at', 'is', null),
          ),
        ]),
      ]),
    );
}

type Row = Awaited<ReturnType<ReturnType<typeof visible>['executeTakeFirstOrThrow']>>;

const summaryOf = (row: Row, membershipId: string) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  sharedWith: row.shared_with as DashboardSharing,
  teamId: row.team_id,
  teamName: row.team_name,
  mine: row.created_by === membershipId,
  updatedAt: iso(row.updated_at),
});

/** What a member chose for a tile, in one order, to tell whether a save changed it. */
const partsOf = ({ reportId, chart, target }: DashboardBody['tiles'][number]) => [
  reportId,
  chart,
  target === null ? null : [target.value, target.better, target.within],
];

/** A tile in one line, for the log: "Awards by year (figure, higher is better than 20, within 10%)". */
const tileLine = ({ reportName, chart, target }: Dashboard['tiles'][number]): string =>
  `${reportName} (${[
    chart,
    ...(target === null
      ? []
      : [`target ${String(target.value)}, ${target.better}, within ${String(target.within)}`]),
  ].join(', ')})`;

export function dashboardHandlers(deps: InsightDependencies) {
  async function read(tx: Tx, dashboardId: string, membershipId: string): Promise<Dashboard> {
    const row = await visible(tx, membershipId).where('d.id', '=', dashboardId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const tiles = await db(tx)
      .selectFrom('insight.dashboard_tile as tile')
      .innerJoin('insight.report_definition as r', 'r.id', 'tile.report_id')
      .select([
        'tile.report_id',
        'tile.chart',
        'tile.target_value',
        'tile.target_better',
        'tile.target_within',
        'r.name',
        'r.archived_at',
      ])
      .where('tile.dashboard_id', '=', dashboardId)
      .orderBy('tile.position')
      .execute();
    return {
      ...summaryOf(row, membershipId),
      tiles: tiles.map((tile) => ({
        reportId: tile.report_id,
        reportName: tile.name,
        chart: tile.chart as DashboardChart,
        target:
          tile.target_value === null || tile.target_within === null
            ? null
            : {
                value: Number(tile.target_value),
                better: tile.target_better as Target['better'],
                within: tile.target_within,
              },
        archived: tile.archived_at !== null,
      })),
    };
  }

  /** Refuses a team the member is not in, and a tile whose report is not in use or cannot be drawn as asked. */
  async function check(
    tx: Tx,
    body: DashboardBody,
    membershipId: string,
    before: readonly { readonly reportId: string; readonly chart: string }[] = [],
  ): Promise<void> {
    if (body.teamId !== null && !(await teamsOf(tx, membershipId)).has(body.teamId)) {
      throw deps.refuse(400, insightRefusals.notYourTeam);
    }
    const ids = [...new Set(body.tiles.map(({ reportId }) => reportId))];
    if (ids.length === 0) return;
    const charts = new Map<string, readonly DashboardChart[]>();
    for (const id of ids) {
      const report = await readDefinitionRow(tx, id);
      if (report?.kind !== 'warehouse' || report.archived_at !== null) {
        throw deps.refuse(400, insightRefusals.tileReport);
      }
      charts.set(id, chartsFor(inputOf(report)));
    }
    // A tile already on the page keeps its chart after its report's groups changed: the page
    // shows a table instead. Only what the member chooses now is checked.
    const chosen = (tile: { reportId: string; chart: string }) => `${tile.reportId} ${tile.chart}`;
    const kept = new Set(before.map(chosen));
    if (
      body.tiles.some(
        (tile) => !kept.has(chosen(tile)) && !charts.get(tile.reportId)?.includes(tile.chart),
      )
    ) {
      throw deps.refuse(400, insightRefusals.tileChart);
    }
  }

  async function writeTiles(
    tx: Tx,
    dashboardId: string,
    tiles: DashboardBody['tiles'],
  ): Promise<void> {
    await db(tx)
      .deleteFrom('insight.dashboard_tile')
      .where('dashboard_id', '=', dashboardId)
      .execute();
    if (tiles.length === 0) return;
    await db(tx)
      .insertInto('insight.dashboard_tile')
      .values((eb) =>
        tiles.map((tile, position) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          dashboard_id: dashboardId,
          report_id: tile.reportId,
          chart: tile.chart,
          target_value: tile.target?.value ?? null,
          target_better: tile.target?.better ?? null,
          target_within: tile.target?.within ?? null,
          position,
        })),
      )
      .execute();
  }

  /** The member's own dashboard, locked, or a refusal: missing if they cannot see it, 409 if it is not theirs. */
  async function own(tx: Tx, dashboardId: string, membershipId: string) {
    const row = await visible(tx, membershipId)
      .where('d.id', '=', dashboardId)
      .forUpdate('d')
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.created_by !== membershipId) throw deps.refuse(409, insightRefusals.notYourDashboard);
    return row;
  }

  async function listDashboards({ tx, context }: Args<unknown>): Promise<DashboardList> {
    const me = context.membership.id;
    // One more than the list holds, to tell whether it is cut short.
    const found = await visible(tx, me)
      .orderBy('d.name')
      .orderBy('d.id')
      .limit(MAX_LISTED_DASHBOARDS + 1)
      .execute();
    const rows = found.slice(0, MAX_LISTED_DASHBOARDS);
    const counts = new Map<string, number>();
    if (rows.length > 0) {
      const tiles = await db(tx)
        .selectFrom('insight.dashboard_tile')
        .select((eb) => ['dashboard_id', eb.fn.countAll<string>().as('tiles')])
        .where(
          'dashboard_id',
          'in',
          rows.map((row) => row.id),
        )
        .groupBy('dashboard_id')
        .execute();
      for (const row of tiles) counts.set(row.dashboard_id, Number(row.tiles));
    }
    return {
      dashboards: rows.map((row) => ({ ...summaryOf(row, me), tiles: counts.get(row.id) ?? 0 })),
      ...(found.length > rows.length ? { truncated: true } : {}),
    };
  }

  async function listDashboardTeams({ tx, context }: Args<unknown>): Promise<DashboardTeams> {
    const teams = await teamsOf(tx, context.membership.id);
    return { teams: [...teams].map(([id, name]) => ({ id, name })) };
  }

  const getDashboard = ({ tx, context, input }: Args<DashboardParams>) =>
    read(tx, input.params.dashboardId, context.membership.id);

  async function createDashboard({ tx, context, input }: Args<{ body: DashboardBody }>) {
    const me = context.membership.id;
    const body = tidy(input.body);
    await check(tx, body, me);
    const { id } = await db(tx)
      .insertInto('insight.dashboard')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        name: body.name,
        description: body.description,
        shared_with: body.sharedWith,
        team_id: body.teamId,
        created_by: me,
        updated_by: me,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeTiles(tx, id, body.tiles);
    await context.audit.record({ action: 'insight.dashboard.created', entityId: id });
    return read(tx, id, me);
  }

  async function updateDashboard({
    tx,
    context,
    input,
  }: Args<DashboardParams & { body: DashboardBody }>) {
    const me = context.membership.id;
    const { dashboardId } = input.params;
    const body = tidy(input.body);
    const before = await own(tx, dashboardId, me);
    const was = await read(tx, dashboardId, me);
    await check(tx, body, me, was.tiles);
    const set = {
      name: body.name,
      description: body.description,
      shared_with: body.sharedWith,
      team_id: body.teamId,
    };
    const changed = (['name', 'description', 'shared_with', 'team_id'] as const).filter(
      (field) => before[field] !== set[field],
    );
    const tilesChanged =
      JSON.stringify(was.tiles.map(partsOf)) !== JSON.stringify(body.tiles.map(partsOf));
    if (changed.length === 0 && !tilesChanged) return was;
    await db(tx)
      .updateTable('insight.dashboard')
      .set({ ...set, updated_by: me })
      .where('id', '=', dashboardId)
      .execute();
    if (tilesChanged) await writeTiles(tx, dashboardId, body.tiles);
    const now = await read(tx, dashboardId, me);
    await context.audit.record({
      action: 'insight.dashboard.changed',
      entityId: dashboardId,
      changes: {
        ...Object.fromEntries(
          changed.map((field) => [
            `insight.dashboard.${field}`,
            { before: before[field], after: set[field] },
          ]),
        ),
        ...(tilesChanged && {
          'insight.dashboard_tile.report_id': {
            before: was.tiles.map(tileLine),
            after: now.tiles.map(tileLine),
          },
        }),
      },
    });
    return now;
  }

  async function removeDashboard({ tx, context, input }: Args<DashboardParams>) {
    const { dashboardId } = input.params;
    await own(tx, dashboardId, context.membership.id);
    await db(tx).deleteFrom('insight.dashboard').where('id', '=', dashboardId).execute();
    await context.audit.record({ action: 'insight.dashboard.removed', entityId: dashboardId });
    return undefined;
  }

  return {
    listDashboards,
    listDashboardTeams,
    getDashboard,
    createDashboard,
    updateDashboard,
    removeDashboard,
  };
}
