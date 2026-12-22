// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Builds the warehouse snapshot (ADR 0016, D14, #214): under the tenant's
// warehouse lock, reads each module's contribution in the caller's
// transaction, keeps a version of every row that changed (history.ts), then
// writes every kept version of every table, with the calendar and rollups,
// as the load script (script.ts) under the classification map.

import { switchableModuleIds, type ModuleId } from '@pixel-scientists/domain/platform';
import {
  keepsHistory,
  warehouseColumns,
  warehouseTableNames,
  warehouseTables,
  type ClassificationLookup,
  type PersonalContribution,
  type WarehouseTableName,
  type WarehouseTenant,
} from '@pixel-scientists/domain/warehouse';

import type { TenantTransaction } from '../../database.ts';
import { settingsTables } from '../settings/tables.ts';
import {
  capture,
  lockWarehouse,
  publishedValues,
  readTables,
  readVersions,
  type CaptureCounts,
  type Version,
} from './history.ts';
import {
  indexDimension,
  publishDerived,
  publishVersions,
  referencedDimensions,
  type PublishedTable,
} from './publish.ts';
import { readPersonalTables } from './personal.ts';
import { writeScript } from './script.ts';

type Rows = readonly Readonly<Record<string, unknown>>[];

/** What a module's server exports to feed the warehouse (WarehouseContribution). */
export interface Contribution {
  readonly module: ModuleId;
  /** Other tools whose records its rows are built from (WarehouseContribution). */
  readonly alsoReads?: readonly ModuleId[];
  readonly tables: Readonly<
    Partial<
      Record<WarehouseTableName, (tx: TenantTransaction, tenant: WarehouseTenant) => Promise<Rows>>
    >
  >;
}

/**
 * The contributions with every table of a tool the tenant has switched off
 * read as empty, so its rows stay out while its tables stay in the script.
 */
export async function switchedOn(
  tx: TenantTransaction,
  contributions: readonly Contribution[],
): Promise<readonly Contribution[]> {
  const on = new Set(
    (
      await settingsTables(tx)
        .selectFrom('app.tenant_module')
        .select('module')
        .where('enabled', '=', true)
        .execute()
    ).map(({ module }) => module),
  );
  const switchable: readonly string[] = switchableModuleIds;
  return contributions.map((contribution) =>
    !switchable.includes(contribution.module) || on.has(contribution.module)
      ? contribution
      : {
          module: contribution.module,
          tables: Object.fromEntries(
            Object.keys(contribution.tables).map((name) => [name, () => Promise.resolve([])]),
          ),
        },
  );
}

/** Reads the modules' rows and keeps a version of each change, under the tenant's lock. */
export async function captureWarehouse(
  tx: TenantTransaction,
  input: {
    readonly tenantId: string;
    readonly tenant: WarehouseTenant;
    readonly contributions: readonly Contribution[];
    readonly classification: ClassificationLookup;
    readonly at: Date;
  },
): Promise<CaptureCounts> {
  await lockWarehouse(tx, input.tenantId);
  return capture(tx, {
    tenantId: input.tenantId,
    tables: await readTables(tx, input.contributions, input.tenant),
    classification: input.classification,
    now: input.at,
  });
}

/**
 * Every table as the warehouse holds it, in the model's order, from the
 * versions given: all of each table's versions, or only those in `send`
 * where it names the table (a feed's changes). Dimension versions in force,
 * the calendar and the rollups always come from `all`.
 */
export function publishTables(input: {
  readonly all: ReadonlyMap<WarehouseTableName, readonly Version[]>;
  readonly send?: ReadonlyMap<WarehouseTableName, readonly Version[]>;
  readonly tenant: WarehouseTenant;
  readonly classification: ClassificationLookup;
}): PublishedTable[] {
  const dimensions = new Map<WarehouseTableName, ReturnType<typeof indexDimension>>();
  for (const dimension of referencedDimensions()) {
    dimensions.set(dimension, indexDimension(input.all.get(dimension) ?? []));
  }
  const derived = new Map(
    publishDerived(input.all.get('commitment') ?? [], input.tenant, input.classification).map(
      (table) => [table.table, table],
    ),
  );
  return warehouseTableNames.flatMap((name) => {
    if (!keepsHistory(name)) return derived.get(name) ?? [];
    const versions = (input.send ?? input.all).get(name) ?? [];
    return [publishVersions(name, versions, dimensions, input.classification)];
  });
}

/** Every kept version of every table that keeps history, or those written after `after`. */
export async function readAllVersions(
  tx: TenantTransaction,
  options: { readonly after?: string } = {},
): Promise<Map<WarehouseTableName, Version[]>> {
  const all = new Map<WarehouseTableName, Version[]>();
  for (const name of warehouseTableNames) {
    if (keepsHistory(name)) all.set(name, await readVersions(tx, name, options));
  }
  return all;
}

/**
 * What publishTables() needs whole to publish a feed's changes: the versions
 * of each dimension a table refers to, and of commitment, which the rollups
 * add up. The rest are not read.
 */
export async function readReferencedVersions(
  tx: TenantTransaction,
): Promise<Map<WarehouseTableName, Version[]>> {
  const all = new Map<WarehouseTableName, Version[]>();
  for (const name of new Set<WarehouseTableName>([...referencedDimensions(), 'commitment'])) {
    if (keepsHistory(name)) all.set(name, await readVersions(tx, name));
  }
  return all;
}

/**
 * Rows as if each were its first version, kept at `at`, for a snapshot made
 * with no database: the starter dashboards' synthetic data (infra/bi).
 */
export function firstVersions(
  tables: ReadonlyMap<WarehouseTableName, Rows>,
  classification: ClassificationLookup,
  at: Date,
): Map<WarehouseTableName, Version[]> {
  const all = new Map<WarehouseTableName, Version[]>();
  let sk = 0;
  for (const name of warehouseTableNames) {
    if (!keepsHistory(name)) continue;
    const allowed = warehouseColumns(name, classification);
    const { key } = warehouseTables[name];
    all.set(
      name,
      (tables.get(name) ?? []).map((row) => {
        sk += 1;
        const values = publishedValues(name, row, allowed);
        return {
          sk: String(sk),
          changeSeq: String(sk),
          rowId: String(values[key]),
          values,
          validFrom: at,
          validTo: null,
        };
      }),
    );
  }
  return all;
}

export async function buildSnapshot(
  tx: TenantTransaction,
  input: {
    readonly tenantId: string;
    readonly tenant: WarehouseTenant;
    readonly contributions: readonly Contribution[];
    readonly classification: ClassificationLookup;
    readonly at: Date;
    readonly maxBytes: number;
    /** Read only once the funder has chosen to send personal data. */
    readonly personal?: PersonalContribution<TenantTransaction>;
  },
): Promise<ReturnType<typeof writeScript> & { readonly personal: boolean }> {
  await captureWarehouse(tx, input);
  const personal = await readPersonalTables(tx, input.personal, input.classification);
  const written = writeScript({
    tenantId: input.tenantId,
    at: input.at,
    tables: [
      ...publishTables({
        all: await readAllVersions(tx),
        tenant: input.tenant,
        classification: input.classification,
      }),
      ...personal,
    ],
    personal: personal.length > 0,
    maxBytes: input.maxBytes,
  });
  return { ...written, personal: personal.length > 0 };
}
