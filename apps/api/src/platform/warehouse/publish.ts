// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The kept versions as the funder's warehouse holds them (#214): each table
// under its star-schema name with starColumns()' columns, one row a version.
// A fact's `<dimension>_sk` is the version of that dimension in force when
// the fact happened: its `at` column's time, or the version's own start if
// that is earlier, since nothing can point at a version not yet kept. A fact
// older than the dimension's first version points at that first version.
// The calendar and the commitments rollup are built from the versions too.

import {
  keepsHistory,
  starColumns,
  starKey,
  starName,
  starTables,
  currentView,
  warehouseTableNames,
  type ClassificationLookup,
  type PersonalTableName,
  type StarColumn,
  type StarTable,
  type WarehouseRow,
  type WarehouseTableName,
  type WarehouseTenant,
} from '@pixel-scientists/domain/warehouse';

import { dateRows } from './date.ts';
import type { Value, Version } from './history.ts';

/** A table as the warehouse holds it: its published name, key, columns and rows. */
export interface PublishedTable {
  readonly table: WarehouseTableName | PersonalTableName;
  readonly name: string;
  readonly key: string;
  readonly columns: readonly StarColumn[];
  readonly rows: readonly (readonly Value[])[];
  /** The view of its current rows, for a table that keeps history. */
  readonly view?: string;
}

type DimensionIndex = ReadonlyMap<string, readonly { sk: string; validFrom: number }[]>;

/** The versions of each row of a dimension, by its id, earliest first. */
export function indexDimension(versions: readonly Version[]): DimensionIndex {
  const index = new Map<string, { sk: string; validFrom: number }[]>();
  for (const version of versions) {
    const list = index.get(version.rowId) ?? [];
    list.push({ sk: version.sk, validFrom: version.validFrom.getTime() });
    index.set(version.rowId, list);
  }
  for (const list of index.values()) list.sort((a, b) => a.validFrom - b.validFrom);
  return index;
}

/** The dimensions any table refers to. */
export function referencedDimensions(): Set<WarehouseTableName> {
  const dimensions = new Set<WarehouseTableName>();
  for (const name of warehouseTableNames) {
    const { refs } = starTables[name] as StarTable;
    for (const dimension of Object.values(refs ?? {})) {
      if (dimension !== undefined) dimensions.add(dimension);
    }
  }
  return dimensions;
}

const timeOf = (value: Value | undefined): number | undefined => {
  if (typeof value !== 'string') return undefined;
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  return Number.isNaN(time) ? undefined : time;
};

function versionInForce(index: DimensionIndex | undefined, id: Value, at: number): string | null {
  if (typeof id !== 'string' || index === undefined) return null;
  const list = index.get(id);
  if (list === undefined || list.length === 0) return null;
  let found = list[0];
  for (const item of list) {
    if (item.validFrom <= at) found = item;
    else break;
  }
  return found?.sk ?? null;
}

/** A table that keeps history, one row a version. */
export function publishVersions(
  table: WarehouseTableName,
  versions: readonly Version[],
  dimensions: ReadonlyMap<WarehouseTableName, DimensionIndex>,
  classification: ClassificationLookup,
): PublishedTable {
  const columns = starColumns(table, classification);
  const { at } = starTables[table] as StarTable;
  const rows = versions.map((version) => {
    const validFrom = version.validFrom.getTime();
    const happened = at === undefined ? undefined : timeOf(version.values[at]);
    const when = happened === undefined ? validFrom : Math.min(happened, validFrom);
    return columns.map(({ source }): Value => {
      switch (source.kind) {
        case 'sk':
          return version.sk;
        case 'column':
          return version.values[source.column] ?? null;
        case 'ref':
          return versionInForce(
            dimensions.get(source.dimension),
            version.values[source.column] ?? null,
            when,
          );
        case 'valid_from':
          return version.validFrom.toISOString();
        case 'valid_to':
          return version.validTo?.toISOString() ?? null;
        case 'is_current':
          return version.validTo === null;
      }
    });
  });
  return {
    table,
    name: starName(table),
    key: starKey(table),
    columns,
    rows,
    view: keepsHistory(table) ? currentView(table) : undefined,
  };
}

function plain(
  table: WarehouseTableName,
  rows: readonly Readonly<Record<string, Value>>[],
  classification: ClassificationLookup,
): PublishedTable {
  const columns = starColumns(table, classification);
  return {
    table,
    name: starName(table),
    key: starKey(table),
    columns,
    rows: rows.map((row) =>
      columns.map(({ source }) => (source.kind === 'column' ? (row[source.column] ?? null) : null)),
    ),
  };
}

/**
 * The calendar, from the first day any version of a commitment was released
 * on to the last, and the commitments rollup, from current commitments.
 */
export function publishDerived(
  commitments: readonly Version[],
  tenant: WarehouseTenant,
  classification: ClassificationLookup,
): PublishedTable[] {
  const days = commitments.flatMap(({ values }) =>
    typeof values['committed_on'] === 'string' ? [values['committed_on']] : [],
  );
  const months = new Map<string, WarehouseRow<'commitment_month'>>();
  for (const { values, validTo } of commitments) {
    // An offer withdrawn is no award now (#1207).
    if (validTo !== null || values['current_amount_minor'] === 0) continue;
    const day = values['committed_on'];
    const programme = values['programme_id'];
    const currency = values['currency'];
    const amount = values['amount_minor'];
    if (typeof day !== 'string' || typeof programme !== 'string' || typeof currency !== 'string')
      continue;
    const month = `${day.slice(0, 7)}-01`;
    const id = `${programme}:${month}:${currency}`;
    const held = months.get(id);
    months.set(id, {
      id,
      month,
      programme_id: programme,
      currency,
      awards: (held?.awards ?? 0) + 1,
      amount_minor: (held?.amount_minor ?? 0) + (typeof amount === 'number' ? amount : 0),
    });
  }
  const sorted = [...months.values()].sort((a, b) => a.id.localeCompare(b.id));
  return [
    plain('date', dateRows([...new Set(days)], tenant), classification),
    plain('commitment_month', sorted, classification),
  ];
}
