// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Ready-made dashboards (ADR 0140): one for each tool, written in code, so a
// funder has something to look at the day a tool is switched on. Each tile is
// a warehouse report nobody has to make first. Opening one works its figures
// out there and then, as running a report does, and keeps none of them. A
// member who sets up reports can copy one, which makes ordinary reports and a
// dashboard they own.

import { moduleIds } from '@pixel-scientists/domain/platform';
import type { ModuleId } from '@pixel-scientists/domain/platform';
import type { WarehouseTableName } from '@pixel-scientists/domain/warehouse';
import { z } from 'zod';

import { reportDefinitionInputSchema } from './definitions.ts';
import type { ReportDefinitionInput } from './definitions.ts';
import { reportFiguresSchema } from './runs.ts';
import { dashboardCharts } from './tiles.ts';
import type { DashboardChart } from './tiles.ts';

type Filter = Extract<ReportDefinitionInput, { kind: 'warehouse' }>['filters'][string];

/** One tile as `ready-made-list.ts` writes it. */
export interface ReadyMadeTile {
  /** What the tile shows, which also names the report a copy makes. */
  readonly name: string;
  /** What is counted, where the name alone does not say. */
  readonly note?: string;
  readonly chart: DashboardChart;
  readonly source: WarehouseTableName;
  readonly measure: string;
  readonly groupBy?: readonly string[];
  readonly where?: readonly (readonly [Filter['field'], Filter['operator'], Filter['value']?])[];
}

export interface ReadyMade {
  /** The tool it is about, which is also its id. */
  readonly tool: ModuleId;
  readonly description: string;
  readonly tiles: readonly ReadyMadeTile[];
}

/** An item's id inside a definition, the same each time, since a definition needs one for each part. */
const itemId = (kind: number, index: number): string =>
  `00000000-0000-4000-800${String(kind)}-${String(index).padStart(12, '0')}`;

/** A tile as the report it runs, and the one a copy makes. */
export function reportOfTile(
  tile: ReadyMadeTile,
): Extract<ReportDefinitionInput, { kind: 'warehouse' }> {
  return {
    kind: 'warehouse',
    name: tile.name,
    description: tile.note ?? null,
    source: tile.source,
    measures: { [itemId(1, 0)]: tile.measure },
    groupBy: Object.fromEntries(
      (tile.groupBy ?? []).map((group, index) => [itemId(2, index), group]),
    ),
    filters: Object.fromEntries(
      (tile.where ?? []).map(([field, operator, value = null], index) => [
        itemId(3, index),
        { field, operator, value },
      ]),
    ),
  };
}

const summaryShape = {
  tool: z.enum(moduleIds),
  description: z.string(),
};

/** The dashboards of the tools that are on, in the menu's order. */
export const readyMadeListSchema = z.object({
  dashboards: z.array(z.object({ ...summaryShape, tiles: z.int().min(1) })),
});

export type ReadyMadeList = z.infer<typeof readyMadeListSchema>;

export const readyMadeDashboardSchema = z.object({
  ...summaryShape,
  tiles: z.array(
    z.object({
      chart: z.enum(dashboardCharts),
      report: reportDefinitionInputSchema,
      /** Null where the organisation has switched off a tool the tile reads. */
      figures: reportFiguresSchema.nullable(),
    }),
  ),
});

export type ReadyMadeDashboard = z.infer<typeof readyMadeDashboardSchema>;

/** The values a text column holds now, or the records an id column names, to filter by. */
export const columnValuesSchema = z.object({
  values: z.array(z.object({ value: z.string(), label: z.string().nullable() })),
  /** Whether there are more than the list holds. */
  more: z.boolean(),
});

export type ColumnValues = z.infer<typeof columnValuesSchema>;

export const MAX_COLUMN_VALUES = 200;

/** Which tool's dashboard to open or copy. */
export const toolInputSchema = z.strictObject({ tool: z.enum(moduleIds) });
