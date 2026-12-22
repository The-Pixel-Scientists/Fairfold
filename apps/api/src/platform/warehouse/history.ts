// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The warehouse's kept history (#214, migration 0293). capture() reads every
// table the modules feed, takes the values the classification map lets the
// warehouse publish, and compares each row with its open version: a new row
// opens a version, a changed one closes its version and opens another, and
// a row that has gone closes its version. Unchanged rows write nothing. Both
// the snapshot download and a feed capture first, under one lock per tenant,
// so two captures never interleave and the change numbers a feed sends come
// in the order they were written.

import { createHash } from 'node:crypto';

import type { ModuleId } from '@pixel-scientists/domain/platform';
import {
  keepsHistory,
  warehouseColumns,
  warehouseTableNames,
  warehouseTables,
  type ClassificationLookup,
  type WarehouseColumn,
  type WarehouseTableName,
  type WarehouseTenant,
} from '@pixel-scientists/domain/warehouse';

import type { TenantTransaction } from '../../database.ts';
import type { Contribution } from './snapshot.ts';

export type Value = string | number | boolean | null;
type Rows = readonly Readonly<Record<string, unknown>>[];

type VersionTables = {
  'app.warehouse_version': {
    tenant_id: string;
    id: { __select__: string; __insert__: never; __update__: never };
    sk: { __select__: string; __insert__: never; __update__: never };
    change_seq: { __select__: string; __insert__: never; __update__: never };
    table_name: string;
    row_id: string;
    row_hash: Buffer;
    /** Written as JSON text. */
    row_values: { __select__: unknown; __insert__: string; __update__: never };
    valid_from: { __select__: Date; __insert__: Date; __update__: never };
    valid_to: { __select__: Date | null; __insert__: never; __update__: Date };
  };
};

export const versionTables = (tx: TenantTransaction) => tx.$extendTables<VersionTables>();

/** One kept version of a row, as the export reads it. */
export interface Version {
  readonly sk: string;
  readonly changeSeq: string;
  readonly rowId: string;
  readonly values: Readonly<Record<string, Value>>;
  readonly validFrom: Date;
  readonly validTo: Date | null;
}

/** Inserts and closes go in batches this size. */
const BATCH = 500;

function valueOf(row: Readonly<Record<string, unknown>>, table: string, column: string): Value {
  const value = Object.hasOwn(row, column) ? row[column] : undefined;
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  throw new Error(`A ${table} row has no value for ${column}.`);
}

/**
 * The values of a row the warehouse publishes, in the model's column order:
 * only the columns warehouseColumns() allows, with `source_module` filled
 * with the feeding module's id. Throws on a missing value, a null in a
 * column that takes none, or a fraction outside a numeric column.
 */
export function publishedValues(
  table: WarehouseTableName,
  row: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
): Record<string, Value> {
  const model = warehouseTables[table];
  const columns = model.columns as Readonly<Record<string, WarehouseColumn>>;
  const values: Record<string, Value> = {};
  for (const name of allowed) {
    const column = columns[name];
    if (column === undefined) continue;
    if (column.from === 'module') {
      values[name] = model.module;
      continue;
    }
    const value = valueOf(row, table, name);
    if (value === null && !column.nullable) throw new Error(`${table}.${name} must not be null.`);
    if (
      typeof value === 'number' &&
      (column.type === 'numeric' ? !Number.isFinite(value) : !Number.isSafeInteger(value))
    ) {
      throw new Error(`${table}.${name} holds a number it cannot.`);
    }
    values[name] = value;
  }
  return values;
}

const hashOf = (values: Readonly<Record<string, Value>>): Buffer =>
  createHash('sha256')
    .update(JSON.stringify(Object.entries(values)))
    .digest();

/**
 * Reads every module-fed table through its contribution, in the model's
 * order, or only the tables `only` feeds.
 */
export async function readTables(
  tx: TenantTransaction,
  contributions: readonly Contribution[],
  tenant: WarehouseTenant,
  only?: ReadonlySet<ModuleId>,
): Promise<Map<WarehouseTableName, Rows>> {
  const fed = new Map<WarehouseTableName, Rows>();
  for (const name of warehouseTableNames) {
    const { module } = warehouseTables[name];
    if (module === 'platform' || only?.has(module) === false) continue;
    const read = contributions.find(
      (contribution) => contribution.module === module && Object.hasOwn(contribution.tables, name),
    )?.tables[name];
    if (read === undefined) throw new Error(`No module feeds the warehouse table ${name}.`);
    fed.set(name, await read(tx, tenant));
  }
  return fed;
}

/** Waits for, then holds until the transaction ends, the tenant's warehouse lock. */
export async function lockWarehouse(tx: TenantTransaction, tenantId: string): Promise<void> {
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn('pg_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.cast(eb.val(`warehouse:${tenantId}`), 'text'),
            eb.cast(eb.val(0), 'bigint'),
          ]),
        ])
        .as('locked'),
    )
    .execute();
}

export interface CaptureCounts {
  /** Versions opened: new rows and changed ones. */
  readonly opened: number;
  /** Versions closed: changed rows and rows that have gone. */
  readonly closed: number;
}

/**
 * Keeps a version of every row whose published values changed since its
 * open version, at `now`. A table missing from `tables` was not read, so its
 * versions stay as they are; one read as empty has all of its closed. Call
 * it after lockWarehouse() in the same transaction.
 */
export async function capture(
  tx: TenantTransaction,
  input: {
    readonly tenantId: string;
    readonly tables: ReadonlyMap<WarehouseTableName, Rows>;
    readonly classification: ClassificationLookup;
    readonly now: Date;
  },
): Promise<CaptureCounts> {
  const db = versionTables(tx);
  let opened = 0;
  let closed = 0;
  for (const name of warehouseTableNames) {
    if (!keepsHistory(name)) continue;
    const rows = input.tables.get(name);
    if (rows === undefined) continue;
    const allowed = warehouseColumns(name, input.classification);
    const { key } = warehouseTables[name];

    const open = new Map<string, { id: string; hash: Buffer }>();
    for (const version of await db
      .selectFrom('app.warehouse_version')
      .select(['id', 'row_id', 'row_hash'])
      .where('table_name', '=', name)
      .where('valid_to', 'is', null)
      .execute()) {
      open.set(version.row_id, { id: version.id, hash: version.row_hash });
    }

    const inserts: {
      tenant_id: string;
      table_name: string;
      row_id: string;
      row_hash: Buffer;
      row_values: string;
      valid_from: Date;
    }[] = [];
    const closes: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const values = publishedValues(name, row, allowed);
      const rowId = String(values[key]);
      if (seen.has(rowId)) throw new Error(`The warehouse table ${name} has ${rowId} twice.`);
      seen.add(rowId);
      const hash = hashOf(values);
      const held = open.get(rowId);
      if (held !== undefined && held.hash.equals(hash)) continue;
      if (held !== undefined) closes.push(held.id);
      inserts.push({
        tenant_id: input.tenantId,
        table_name: name,
        row_id: rowId,
        row_hash: hash,
        row_values: JSON.stringify(values),
        valid_from: input.now,
      });
    }
    for (const [rowId, { id }] of open) if (!seen.has(rowId)) closes.push(id);

    // Close first: the open-version index allows one open version a row.
    for (let start = 0; start < closes.length; start += BATCH) {
      await db
        .updateTable('app.warehouse_version')
        .set({ valid_to: input.now })
        .where('id', 'in', closes.slice(start, start + BATCH))
        .execute();
    }
    for (let start = 0; start < inserts.length; start += BATCH) {
      await db
        .insertInto('app.warehouse_version')
        .values(inserts.slice(start, start + BATCH))
        .execute();
    }
    opened += inserts.length;
    closed += closes.length;
  }
  return { opened, closed };
}

const asValues = (value: unknown): Readonly<Record<string, Value>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, Value>>)
    : {};

/** Every kept version of a table's rows, oldest first. */
export async function readVersions(
  tx: TenantTransaction,
  table: WarehouseTableName,
  options: { readonly after?: string } = {},
): Promise<Version[]> {
  let query = versionTables(tx)
    .selectFrom('app.warehouse_version')
    .select(['sk', 'change_seq', 'row_id', 'row_values', 'valid_from', 'valid_to'])
    .where('table_name', '=', table);
  if (options.after !== undefined) query = query.where('change_seq', '>', options.after);
  const rows = await query.orderBy('sk').execute();
  return rows.map((row) => ({
    sk: row.sk,
    changeSeq: row.change_seq,
    rowId: row.row_id,
    values: asValues(row.row_values),
    validFrom: row.valid_from,
    validTo: row.valid_to,
  }));
}
