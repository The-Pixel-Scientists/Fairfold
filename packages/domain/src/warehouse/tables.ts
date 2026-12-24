// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The warehouse's conformed model (ADR 0016), what each module contributes
// to it, and the classification filter every delivery method applies.

import { moduleReady, type ModuleId } from '../platform/modules.ts';
import { assureTables } from './assure.ts';
import { atlasTables } from './atlas.ts';
import { casesTables } from './cases.ts';
import { connectTables } from './connect.ts';
import { crmTables } from './crm.ts';
import { engageTables } from './engage.ts';
import { fieldTables } from './field.ts';
import { financeTables } from './finance.ts';
import { finderTables } from './finder.ts';
import { formsTables } from './forms.ts';
import { dcaTables } from './dca.ts';
import { fundraisingTables } from './fundraising.ts';
import { fundsTables } from './funds.ts';
import { governanceTables } from './governance.ts';
import { grantsTables } from './grants.ts';
import { impactTables } from './impact.ts';
import { membershipTables } from './membership.ts';
import type { WarehouseColumn } from './model.ts';
import { passportTables } from './passport.ts';
import { peopleTables } from './people.ts';
import { privacyTables } from './privacy.ts';
import type { DataContractVersion } from './registry.ts';
import { sharedTables } from './shared.ts';
import { volunteersTables } from './volunteers.ts';

/** Raised with any change to a table or column; the load script's header names it. */
export const warehouseModelVersion = 26;

export const warehouseTables = {
  ...sharedTables,
  ...grantsTables,
  ...formsTables,
  ...impactTables,
  ...financeTables,
  ...governanceTables,
  ...crmTables,
  ...assureTables,
  ...privacyTables,
  ...engageTables,
  ...fundsTables,
  ...volunteersTables,
  ...fieldTables,
  ...passportTables,
  ...peopleTables,
  ...membershipTables,
  ...casesTables,
  ...atlasTables,
  ...connectTables,
  ...finderTables,
  ...dcaTables,
  ...fundraisingTables,
} as const;

export type WarehouseTableName = keyof typeof warehouseTables;

export const warehouseTableNames = Object.keys(warehouseTables) as WarehouseTableName[];

/** The tables people may see named: those of every finished tool (platform/modules.ts). */
export const offeredWarehouseTableNames = warehouseTableNames.filter((name) =>
  moduleReady(warehouseTables[name].module),
);

/** The tables a module feeds. */
export type WarehouseTableOf<M extends ModuleId> = {
  [T in WarehouseTableName]: (typeof warehouseTables)[T]['module'] extends M ? T : never;
}[WarehouseTableName];

type Columns<T extends WarehouseTableName> = (typeof warehouseTables)[T]['columns'];

/** Numbers for whole numbers (every amount fits) and for figures with decimal places, ISO 8601 text for dates and times. */
type Value<C> = C extends WarehouseColumn
  ? | (C['type'] extends 'integer' | 'bigint' | 'numeric'
        ? number
        : C['type'] extends 'boolean'
          ? boolean
          : string)
    | (C['nullable'] extends true ? null : never)
  : never;

/** One row as a module yields it: every column but `source_module`, which the load script fills. */
export type WarehouseRow<T extends WarehouseTableName> = {
  readonly [K in keyof Columns<T> as Columns<T>[K] extends { from: 'module' } ? never : K]: Value<
    Columns<T>[K]
  >;
};

/** What a contribution needs to know about the tenant. */
export interface WarehouseTenant {
  /** An IANA time zone, such as Europe/London, for turning times into days. */
  readonly timezone: string;
  /** 1 for January to 12 for December. */
  readonly fiscalYearStartMonth: number;
}

/**
 * What a module's `server` exports to feed the warehouse: a reader for each
 * table it feeds. Each runs in the caller's transaction, which is the
 * admin's request under the tenant's row-level security (D14). The load
 * script writes only the columns warehouseColumns() allows, whatever a row
 * holds.
 */
export interface WarehouseContribution<M extends ModuleId, Tx> {
  readonly module: M;
  /** The data contract version it emits; contributionProblems() checks it against the registry. */
  readonly contractVersion?: DataContractVersion<M>;
  /**
   * Other tools whose records its rows are built from, so a feed reads it
   * again when theirs change (ADR 0085). A test holds this to what it reads.
   */
  readonly alsoReads?: readonly ModuleId[];
  readonly tables: {
    readonly [T in WarehouseTableOf<M>]: (
      tx: Tx,
      tenant: WarehouseTenant,
    ) => Promise<readonly WarehouseRow<T>[]>;
  };
}

/** The classification map's shape (packages/db/classification.ts): `{ 'schema.table': { column: { sensitivity } } }`. */
export type ClassificationLookup = Readonly<
  Record<
    string,
    Readonly<Record<string, { readonly sensitivity: string; readonly perField?: unknown }>>
  >
>;

/**
 * The class a column counts at for one of its sources: the source's own, or,
 * for answers classified field by field, the highest the column holds.
 */
export function sourceLevel(
  source: string,
  column: Pick<WarehouseColumn, 'upTo'>,
  classification: ClassificationLookup,
): string | undefined {
  const dot = source.lastIndexOf('.');
  const table = source.slice(0, dot);
  const name = source.slice(dot + 1);
  const columns = Object.hasOwn(classification, table) ? classification[table] : undefined;
  const entry = columns && Object.hasOwn(columns, name) ? columns[name] : undefined;
  if (entry === undefined) return undefined;
  return column.upTo !== undefined && entry.perField !== undefined
    ? column.upTo
    : entry.sensitivity;
}

/**
 * Public and internal values only. Personal data a tenant has opted in to
 * goes through personal.ts instead; special category data never goes.
 */
const allowed: ReadonlySet<string> = new Set(['public', 'internal']);

function sensitivityOf(
  source: string,
  column: WarehouseColumn,
  classification: ClassificationLookup,
  where: string,
) {
  const level = sourceLevel(source, column, classification);
  if (level === undefined) {
    throw new Error(`${where} comes from ${source}, which the classification map does not list.`);
  }
  return level;
}

/**
 * A table's columns that a contribution may emit, in order: those whose
 * every source is public or internal in the classification map. Throws if a
 * source is not in the map, or if the table's key would be left out.
 */
export function warehouseColumns(
  table: WarehouseTableName,
  classification: ClassificationLookup,
): string[] {
  const { key, columns } = warehouseTables[table];
  const names = Object.entries(columns as Record<string, WarehouseColumn>)
    .filter(([name, value]) => {
      const { from } = value;
      if (from === 'module') return true;
      const levels = from.map((source) =>
        sensitivityOf(source, value, classification, `${table}.${name}`),
      );
      return levels.every((level) => allowed.has(level));
    })
    .map(([name]) => name);
  if (!names.includes(key)) {
    throw new Error(`The key ${table}.${key} has a source that is neither public nor internal.`);
  }
  return names;
}
