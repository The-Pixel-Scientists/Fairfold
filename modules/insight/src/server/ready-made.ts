// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ready-made dashboards (ADR 0140), and the values a report's filter can
// choose from. The platform has already checked the session, the permission
// and that insight is on. A ready-made dashboard is of one tool, so it is
// only there while that tool is on, with the tiles whose records the reader's
// own role opens. Its figures are worked out in the request
// and answered once: the audit event says who opened which version of the
// page and nothing about what it showed.

import { modules } from '@pixel-scientists/domain/platform';
import type { ModuleId } from '@pixel-scientists/domain/platform';
import {
  opensTable,
  warehouseTables,
  type WarehouseTableName,
} from '@pixel-scientists/domain/warehouse';

import {
  MAX_COLUMN_VALUES,
  namesRecords,
  readyMadeDashboards,
  reportOfTile,
  type ColumnValues,
  type Dashboard,
  type ReadyMade,
  type ReadyMadeDashboard,
  type ReadyMadeList,
  type ReportDefinition,
  type ReportDefinitionInput,
} from '../contracts/index.ts';
import { insightDb, type Args, type InsightDependencies, type Reader, type Tx } from './context.ts';
import type { DashboardBody } from './dashboards.ts';
import { figuresOf, readingOnce } from './figures.ts';
import { serverRefusals } from './messages.ts';
import { namesOf } from './names.ts';

export interface ToolInput {
  readonly body: { readonly tool: ModuleId };
}

export interface ColumnQuery {
  readonly query: { readonly source: WarehouseTableName; readonly column: string };
}

/** The other handlers a copy is made with, so it is checked, versioned and audited as any is. */
export interface CopyWith {
  readonly createReportDefinition: (
    args: Args<{ body: ReportDefinitionInput }>,
  ) => Promise<ReportDefinition>;
  readonly createDashboard: (args: Args<{ body: DashboardBody }>) => Promise<Dashboard>;
}

const LONGEST_NAME = 200;

/** `wanted`, or the first of "wanted (2)", "wanted (3)" and so on that no report has. */
export function freeName(wanted: string, taken: Set<string>): string {
  for (let copy = 1; ; copy += 1) {
    const end = copy === 1 ? '' : ` (${String(copy)})`;
    const name = `${wanted.slice(0, LONGEST_NAME - end.length)}${end}`;
    if (!taken.has(name.toLowerCase())) {
      taken.add(name.toLowerCase());
      return name;
    }
  }
}

export function readyMadeHandlers(deps: InsightDependencies, copyWith: CopyWith) {
  /** The ready-made dashboards of the tools that are on, each with the tiles this reader may see. */
  async function openTo(tx: Tx, { permissions }: Reader): Promise<readonly ReadyMade[]> {
    const on = await deps.toolsOn(tx);
    return readyMadeDashboards
      .filter(({ tool }) => on.has(tool))
      .map((each) => ({
        ...each,
        tiles: each.tiles.filter((tile) => opensTable(reportOfTile(tile).source, permissions)),
      }))
      .filter(({ tiles }) => tiles.length > 0);
  }

  async function find(tx: Tx, reader: Reader, tool: ModuleId): Promise<ReadyMade> {
    const found = (await openTo(tx, reader)).find((each) => each.tool === tool);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  async function listReadyMadeDashboards({ tx, context }: Args<unknown>): Promise<ReadyMadeList> {
    const open = await openTo(tx, context.membership);
    return {
      dashboards: open.map(({ tool, description, tiles }) => ({
        tool,
        description,
        tiles: tiles.length,
      })),
    };
  }

  async function openReadyMadeDashboard({
    tx,
    context,
    input,
  }: Args<ToolInput>): Promise<ReadyMadeDashboard> {
    const { tool, description, tiles } = await find(tx, context.membership, input.body.tool);
    const once = readingOnce(deps);
    const worked: ReadyMadeDashboard['tiles'] = [];
    for (const tile of tiles) {
      const report = reportOfTile(tile);
      const result = await figuresOf(once, tx, context.membership, report);
      worked.push({
        chart: tile.chart,
        report,
        figures: result.status === 'figures' ? result.figures : null,
      });
    }
    await context.audit.record({
      action: 'insight.ready_made.opened',
      entityId: context.membership.id,
    });
    return { tool, description, tiles: worked };
  }

  async function copyReadyMadeDashboard({
    tx,
    context,
    input,
  }: Args<ToolInput>): Promise<Dashboard> {
    const { tool, description, tiles } = await find(tx, context.membership, input.body.tool);
    const { label } = modules[tool];
    const rows = await insightDb(tx)
      .selectFrom('insight.report_definition')
      .select('name')
      .execute();
    const taken = new Set(rows.map(({ name }) => name.toLowerCase()));
    const copied: DashboardBody['tiles'][number][] = [];
    for (const tile of tiles) {
      const body = { ...reportOfTile(tile), name: freeName(`${label}: ${tile.name}`, taken) };
      const { id } = await copyWith.createReportDefinition({ tx, context, input: { body } });
      copied.push({ reportId: id, chart: tile.chart, target: null });
    }
    return copyWith.createDashboard({
      tx,
      context,
      input: {
        body: { name: label, description, sharedWith: 'owner', teamId: null, tiles: copied },
      },
    });
  }

  async function listColumnValues({
    tx,
    context,
    input,
  }: Args<ColumnQuery>): Promise<ColumnValues> {
    const { source, column } = input.query;
    const columns: Readonly<Record<string, { type: string }>> = warehouseTables[source].columns;
    const type = Object.hasOwn(columns, column) ? columns[column]?.type : undefined;
    // Text is chosen from a list, and so is a record that has a name. Nothing else is.
    if (type !== 'text' && !(type === 'uuid' && namesRecords(column))) throw deps.notFound();
    const read = await deps.warehouseRows(tx, source, context.membership);
    if (read.status === 'off') throw deps.refuse(409, serverRefusals.sourceOff);
    if (read.status === 'unavailable') throw deps.refuse(409, serverRefusals.sourceUnavailable);
    if (read.status === 'closed') throw deps.refuse(409, serverRefusals.sourceClosed);
    if (!read.columns.includes(column)) throw deps.refuse(409, serverRefusals.columnUnavailable);
    const found = new Set<string>();
    for (const row of read.rows) {
      const value = row[column];
      // A filter's value holds up to 200 characters.
      if (typeof value === 'string' && value !== '' && value.length <= 200) found.add(value);
    }
    const names: Record<string, string> =
      type === 'uuid' ? await namesOf(deps, tx, context.membership, column, found) : {};
    const values = [...found]
      .map((value) => ({ value, label: names[value] ?? null }))
      .filter(({ label }) => type === 'text' || label !== null)
      .sort((a, b) => (a.label ?? a.value).localeCompare(b.label ?? b.value, 'en'));
    return { values: values.slice(0, MAX_COLUMN_VALUES), more: values.length > MAX_COLUMN_VALUES };
  }

  return {
    listReadyMadeDashboards,
    openReadyMadeDashboard,
    copyReadyMadeDashboard,
    listColumnValues,
  };
}
