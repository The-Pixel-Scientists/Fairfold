// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A report's form as plain values, and the contract's input built from them.
// Each measure, group and filter keeps its item id, so a save changes only
// what the person changed.

import { warehouseTables } from '@pixel-scientists/domain/warehouse';
import type { WarehouseTableName } from '@pixel-scientists/domain/warehouse';

import { monitoringBreakdowns, namesRecords } from '../../contracts/index.ts';
import type {
  MonitoringBreakdown,
  MonitoringFilter,
  ReportDefinition,
  ReportDefinitionInput,
  ReportKind,
} from '../../contracts/index.ts';
import { draftFilterOf, filterOf } from './filters.ts';
import type { DraftFilter } from './filters.ts';

export interface Draft {
  kind: ReportKind;
  name: string;
  description: string;
  /** A warehouse table, or an equality monitoring question's code. */
  source: string;
  /** Warehouse: `count` and `sum.<column>` choices. */
  measures: string[];
  /** Warehouse: columns. */
  groupBy: string[];
  /** Warehouse: which rows count. */
  filters: DraftFilter[];
  /** Monitoring: the round it counts, which is the one filter the server runs today. */
  round: string;
  /** Monitoring: what the answers are split by, or nothing. */
  breakdown: MonitoringBreakdown | '';
}

type Items = Readonly<Record<string, string>>;

export const emptyDraft = (kind: ReportKind): Draft => ({
  kind,
  name: '',
  description: '',
  source: kind === 'warehouse' ? 'programme' : '',
  measures: ['count'],
  groupBy: [],
  filters: [],
  round: '',
  breakdown: '',
});

const values = (items: Items): string[] => Object.values(items);

export function draftOf(report: ReportDefinition): Draft {
  const round = Object.values(report.filters).find(
    (filter) => 'field' in filter && filter.field === 'round',
  );
  return {
    kind: report.kind,
    name: report.name,
    description: report.description ?? '',
    source: report.source,
    measures: report.kind === 'warehouse' ? values(report.measures) : [],
    groupBy: report.kind === 'warehouse' ? values(report.groupBy) : [],
    filters:
      report.kind === 'warehouse'
        ? Object.entries(report.filters).map(([id, filter]) =>
            draftFilterOf(report.source, id, filter),
          )
        : [],
    round: round !== undefined && typeof round.value === 'string' ? round.value : '',
    breakdown:
      report.kind === 'monitoring'
        ? (monitoringBreakdowns.find((value) => values(report.groupBy).includes(value)) ?? '')
        : '',
  };
}

/** The columns a warehouse report may count, add up or group by. */
export function columnsOf(source: string): [string, { type: string }][] {
  const table = (warehouseTables as Record<string, { columns: Record<string, { type: string }> }>)[
    source
  ];
  return Object.entries(table?.columns ?? {}).filter(([name]) => name !== 'source_module');
}

const isNumber = (type: string) => ['integer', 'bigint', 'numeric'].includes(type);

/** Numbers that place, date or rate a row. Added up they mean nothing. */
const notAddedUp: ReadonlySet<string> = new Set([
  'year',
  'quarter',
  'month',
  'fiscal_year',
  'fiscal_quarter',
  'position',
  'number',
  'version',
  'weight',
  'quorum',
  'likelihood',
  'impact',
  'target_likelihood',
  'target_impact',
  'severity',
  'fit_score',
  'time_percent',
]);

/** Whether the form offers the column to add up. */
export const canAddUp = (column: string, type: string): boolean =>
  isNumber(type) && !notAddedUp.has(column);

/**
 * Whether the form offers the column to group by: not an id that names no
 * record, nor an amount, which would make a group of nearly every row.
 */
export const canGroupBy = (column: string, type: string): boolean =>
  !(column === 'id' || (column.endsWith('_id') && !namesRecords(column))) &&
  !(type === 'numeric' || column.endsWith('_minor') || column === 'position');

export const isWarehouseTable = (source: string): source is WarehouseTableName =>
  Object.hasOwn(warehouseTables, source);

/** Keeps the id of each value already in the report, and gives a new one to the rest. */
function keyed(before: Items, chosen: readonly string[]): Record<string, string> {
  const kept = Object.fromEntries(Object.entries(before).map(([id, value]) => [value, id]));
  return Object.fromEntries(chosen.map((value) => [kept[value] ?? crypto.randomUUID(), value]));
}

/**
 * The body to send. A monitoring report counts one question for one round, as the server runs it
 * today: saving keeps the round filter's id and drops any other filter an
 * older version held. What the server will not accept is refused by the
 * contract's checks in call().
 */
export function inputOf(draft: Draft, before: ReportDefinition | null): ReportDefinitionInput {
  const common = {
    name: draft.name,
    description: draft.description.trim() === '' ? null : draft.description,
    source: draft.source,
  };
  if (draft.kind === 'warehouse') {
    return {
      kind: 'warehouse',
      ...common,
      source: draft.source as WarehouseTableName,
      measures: keyed(before?.kind === 'warehouse' ? before.measures : {}, draft.measures),
      groupBy: keyed(before?.groupBy ?? {}, draft.groupBy),
      filters: Object.fromEntries(
        draft.filters.map((filter, index) => [
          filter.id,
          filterOf(draft.source, filter, index + 1),
        ]),
      ),
    };
  }
  const roundId = Object.entries(before?.kind === 'monitoring' ? before.filters : {}).find(
    ([, filter]) => filter.field === 'round',
  )?.[0];
  const round: [string, MonitoringFilter][] =
    draft.round === ''
      ? []
      : [[roundId ?? crypto.randomUUID(), { field: 'round', operator: 'eq', value: draft.round }]];
  return {
    kind: 'monitoring',
    ...common,
    groupBy: keyed(
      before?.kind === 'monitoring' ? before.groupBy : {},
      draft.breakdown === '' ? [] : [draft.breakdown],
    ) as Record<string, MonitoringBreakdown>,
    filters: Object.fromEntries(round),
  };
}
