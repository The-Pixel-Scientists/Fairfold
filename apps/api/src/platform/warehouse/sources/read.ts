// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One read of a source of figures, in the worker (ADR 0130). It reads the
// source's table in the funder's own warehouse, matches each row to a record
// by Fairfold's own id, checks every cell against the kind of its figure, and
// makes what Fairfold shows the same as what the table says: records whose
// row has gone lose their figures. It writes to `app.warehouse_figure` alone,
// so nothing staff typed, and no stage, decision or payment, ever changes.
//
// A row is left out, and counted, when its id is no record here, when a
// person applied for themselves, and when two rows are about one record. A
// table that is empty, or whose rows match nothing, fails the read instead,
// and the figures already here stay.

import type { DB } from '@pixel-scientists/db/generated/app';
import {
  currencyOf,
  figureValue,
  readFigures,
  warehouseDay,
  type Currency,
  type CustomValue,
  type Figure,
  type FigureRecord,
} from '@pixel-scientists/domain/platform';
import type { LeftOut, SourceProblem } from '@pixel-scientists/domain/warehouse';

import type { AuditEvent } from '../../../audit/writer.ts';
import type { TenantTransaction } from '../../../database.ts';
import { bigQueryReader, postgresReader, SourceFailure, type Cells } from '../feeds/reader.ts';
import type { TableReader } from '../feeds/reader.ts';
import {
  feedRowColumns,
  GIVEN_UP_MILLIS,
  openFeedCredential,
  reachWarehouse,
  SPACING_MILLIS,
  type FeedRow,
  type FeedRunDependencies,
  type RunOutcome,
} from '../feeds/run.ts';
import { FeedFailure } from '../feeds/writer.ts';

export const sourceTables = (tx: TenantTransaction) =>
  tx.$extendTables<
    Pick<
      DB,
      | 'app.warehouse_feed'
      | 'app.warehouse_source'
      | 'app.warehouse_read'
      | 'app.warehouse_figure'
      | 'app.tenant'
    >
  >();

/** The modules' word on which ids are records a figure can be about. */
export interface FigureHolders {
  readonly organisations: (
    tx: TenantTransaction,
    ids: readonly string[],
  ) => Promise<ReadonlySet<string>>;
  /** Submitted applications, each with whether an organisation made it. */
  readonly applications: (
    tx: TenantTransaction,
    ids: readonly string[],
  ) => Promise<ReadonlyMap<string, { readonly byOrganisation: boolean }>>;
}

export interface SourceReadDependencies extends Omit<
  FeedRunDependencies,
  'contributions' | 'personal' | 'writer'
> {
  readonly holders: FigureHolders;
  /** For tests: the reader, in place of the feed's own. */
  readonly reader?: (feed: FeedRow, credential: string | null) => TableReader;
}

/** What a record is shown: its values by figure key, and the day they are for. */
export interface RecordValues {
  readonly figures: Readonly<Record<string, CustomValue>>;
  readonly asOf: string | null;
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/** How a source's rows are laid out: the id, the date where there is one, then each figure. */
interface Layout {
  readonly figures: readonly Figure[];
  readonly dated: boolean;
}

const idOf = (row: Cells): string => row[0]?.trim().toLowerCase() ?? '';

/** The rows as each record's values, with what was left out and why. */
export function recordValues(
  rows: readonly Cells[],
  { figures, dated }: Layout,
  currency: Currency,
  allowed: (id: string) => 'yes' | 'unknown' | 'person',
): { values: Map<string, RecordValues>; leftOut: LeftOut } {
  const times = new Map<string, number>();
  for (const row of rows) times.set(idOf(row), (times.get(idOf(row)) ?? 0) + 1);

  const values = new Map<string, RecordValues>();
  const repeated = new Set<string>();
  const wrong = new Map<string, number>();
  let unknown = 0;
  let person = 0;
  let dates = 0;
  for (const row of rows) {
    const id = idOf(row);
    const standing = UUID.test(id) ? allowed(id) : 'unknown';
    if (standing !== 'yes') {
      if (standing === 'person') person += 1;
      else unknown += 1;
      continue;
    }
    if ((times.get(id) ?? 0) > 1) {
      repeated.add(id);
      continue;
    }
    const found: Record<string, CustomValue> = {};
    for (const [index, figure] of figures.entries()) {
      const value = figureValue(figure, row[index + (dated ? 2 : 1)] ?? null, currency);
      if (value === undefined) wrong.set(figure.key, (wrong.get(figure.key) ?? 0) + 1);
      else if (value !== null) found[figure.key] = value;
    }
    const day = dated ? (row[1]?.trim() ?? '') : '';
    const asOf = warehouseDay(day);
    if (day !== '' && asOf === null) dates += 1;
    if (Object.keys(found).length > 0) values.set(id, { figures: found, asOf });
  }
  return {
    values,
    leftOut: {
      unknown,
      person,
      repeated: repeated.size,
      dates,
      values: Object.fromEntries(wrong),
    },
  };
}

const sameFigures = (a: unknown, b: Readonly<Record<string, CustomValue>>): boolean => {
  const held = (a ?? {}) as Readonly<Record<string, unknown>>;
  const keys = Object.keys(held);
  return keys.length === Object.keys(b).length && keys.every((key) => held[key] === b[key]);
};

/** Rows written in one statement, well under PostgreSQL's 65,535 parameters. */
const BATCH = 2_000;

function* batches<T>(items: readonly T[]): Generator<readonly T[]> {
  for (let start = 0; start < items.length; start += BATCH) yield items.slice(start, start + BATCH);
}

/** Makes the source's figures exactly `values`, and answers how many records' figures are different. */
async function keep(
  tx: TenantTransaction,
  source: { readonly id: string; readonly record: FigureRecord },
  values: ReadonlyMap<string, RecordValues>,
  now: Date,
): Promise<number> {
  const db = sourceTables(tx);
  const column = source.record === 'organisation' ? 'organisation_id' : 'application_id';
  const rows = await db
    .selectFrom('app.warehouse_figure')
    .select((eb) => [
      'id',
      `${column} as record_id`,
      'figures',
      eb.cast<string | null>('as_of', 'text').as('as_of'),
    ])
    .where('source_id', '=', source.id)
    .execute();
  const held = new Map(rows.map((row) => [row.record_id, row]));

  const gone = rows.filter(({ record_id: id }) => id === null || !values.has(id));
  for (const batch of batches(gone)) {
    await db
      .deleteFrom('app.warehouse_figure')
      .where(
        'id',
        'in',
        batch.map(({ id }) => id),
      )
      .execute();
  }

  let changed = gone.length;
  const writes = [...values].filter(([id, value]) => {
    const before = held.get(id);
    if (before === undefined || !sameFigures(before.figures, value.figures)) {
      changed += 1;
      return true;
    }
    return before.as_of !== value.asOf;
  });
  for (const batch of batches(writes)) {
    await db
      .insertInto('app.warehouse_figure')
      .values((eb) =>
        batch.map(([id, value]) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          source_id: source.id,
          [column]: id,
          figures: JSON.stringify(value.figures),
          as_of: value.asOf,
          read_at: now,
        })),
      )
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'source_id', column]).doUpdateSet((eb) => ({
          figures: eb.ref('excluded.figures'),
          as_of: eb.ref('excluded.as_of'),
        })),
      )
      .execute();
  }
  await db
    .updateTable('app.warehouse_figure')
    .set({ read_at: now })
    .where('source_id', '=', source.id)
    .execute();
  return changed;
}

/** Runs the waiting read `readId`; one already finished, or not found, is left alone. */
export async function readSource(
  tx: TenantTransaction,
  deps: SourceReadDependencies,
  readId: string,
  audit: (event: AuditEvent) => Promise<void>,
): Promise<RunOutcome> {
  const db = sourceTables(tx);
  const now = deps.now ?? (() => new Date());
  const read = await db
    .selectFrom('app.warehouse_read')
    .select(['id', 'source_id', 'status', 'tenant_id'])
    .where('id', '=', readId)
    .forUpdate()
    .executeTakeFirst();
  if (read === undefined) return 'missing';
  if (read.status !== 'waiting') return 'done';
  const source = await db
    .selectFrom('app.warehouse_source')
    .select([
      'id',
      'feed_id',
      'record',
      'table_name',
      'id_column',
      'date_column',
      'figures',
      'archived_at',
    ])
    .where('id', '=', read.source_id)
    .executeTakeFirstOrThrow();
  const feed = await db
    .selectFrom('app.warehouse_feed')
    .select(feedRowColumns)
    .where('id', '=', source.feed_id)
    .executeTakeFirstOrThrow();

  const fail = async (problem: SourceProblem): Promise<RunOutcome> => {
    await db
      .updateTable('app.warehouse_read')
      .set({ status: 'failed', finished_at: now(), problem })
      .where('id', '=', read.id)
      .execute();
    return 'done';
  };
  if (source.archived_at !== null || feed.archived_at !== null) return fail('archived');

  const figures = readFigures(source.figures);
  const dated = source.date_column !== null;
  let rows: readonly Cells[];
  try {
    const credential = openFeedCredential(deps, read.tenant_id, feed);
    rows = await readerFor(deps, tx, feed, credential).read({
      table: source.table_name,
      columns: [
        source.id_column,
        ...(source.date_column === null ? [] : [source.date_column]),
        ...figures.map(({ column }) => column),
      ],
    });
  } catch (error) {
    if (error instanceof SourceFailure) return fail(error.problem);
    if (error instanceof FeedFailure) {
      return fail(error.problem === 'refused_data' ? 'target_failed' : error.problem);
    }
    return fail('internal');
  }
  if (rows.length === 0) return fail('empty');

  const record: FigureRecord = source.record === 'grant' ? 'grant' : 'organisation';
  const ids = [...new Set(rows.map(idOf))].filter((id) => UUID.test(id));
  let allowed: (id: string) => 'yes' | 'unknown' | 'person';
  if (record === 'organisation') {
    const known = await deps.holders.organisations(tx, ids);
    allowed = (id) => (known.has(id) ? 'yes' : 'unknown');
  } else {
    const known = await deps.holders.applications(tx, ids);
    allowed = (id) => {
      const application = known.get(id);
      if (application === undefined) return 'unknown';
      return application.byOrganisation ? 'yes' : 'person';
    };
  }
  // The one tenant this transaction sees. The worker may read its currency and not its id.
  const tenant = await db
    .selectFrom('app.tenant')
    .select('base_currency')
    .executeTakeFirstOrThrow();
  const { values, leftOut } = recordValues(
    rows,
    { figures, dated },
    currencyOf(tenant.base_currency),
    allowed,
  );
  if (leftOut.unknown === rows.length) return fail('no_match');

  const changed = await keep(tx, { id: source.id, record }, values, now());
  await db
    .updateTable('app.warehouse_read')
    .set({
      status: 'succeeded',
      finished_at: now(),
      row_count: rows.length,
      record_count: values.size,
      changed_count: changed,
      left_out: JSON.stringify(leftOut),
    })
    .where('id', '=', read.id)
    .execute();
  if (changed > 0) {
    await audit({
      action: 'platform.warehouse_source.figures_changed',
      entityId: source.id,
      changes: {
        'app.warehouse_read.changed_count': { after: changed },
        'app.warehouse_read.record_count': { after: values.size },
      },
    });
  }
  return 'done';
}

function readerFor(
  deps: SourceReadDependencies,
  tx: TenantTransaction,
  feed: FeedRow,
  credential: string | null,
): TableReader {
  if (deps.reader !== undefined) return deps.reader(feed, credential);
  const reach = reachWarehouse(deps, tx, feed, credential);
  return reach.kind === 'bigquery' ? bigQueryReader(reach.options) : postgresReader(reach.options);
}

/**
 * The tenant's sources that are due, each given a waiting read, whose ids are
 * returned for the caller to queue. After a read that failed, a daily source
 * is tried again in an hour: its table may only have been part way through
 * being rebuilt.
 */
export async function scheduleReads(tx: TenantTransaction, now: Date): Promise<string[]> {
  const db = sourceTables(tx);
  const sources = await db
    .selectFrom('app.warehouse_source as source')
    .innerJoin('app.warehouse_feed as feed', 'feed.id', 'source.feed_id')
    .select(['source.id', 'source.schedule'])
    .where('source.archived_at', 'is', null)
    .where('feed.archived_at', 'is', null)
    .execute();
  const reads: string[] = [];
  for (const source of sources) {
    const latest = await db
      .selectFrom('app.warehouse_read')
      .select(['id', 'status', 'requested_at'])
      .where('source_id', '=', source.id)
      .orderBy('requested_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    const since = latest === undefined ? Infinity : now.getTime() - latest.requested_at.getTime();
    if (latest?.status === 'waiting') {
      if (since < GIVEN_UP_MILLIS) continue;
      await db
        .updateTable('app.warehouse_read')
        .set({ status: 'failed', finished_at: now, problem: 'internal' })
        .where('id', '=', latest.id)
        .where('status', '=', 'waiting')
        .execute();
    }
    if (source.schedule === 'paused') continue;
    const spacing =
      source.schedule === 'hourly' || latest?.status !== 'succeeded'
        ? SPACING_MILLIS.hourly
        : SPACING_MILLIS.daily;
    if (since < spacing) continue;
    const inserted = await db
      .insertInto('app.warehouse_read')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        source_id: source.id,
        reason: 'schedule',
      }))
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'source_id']).where('status', '=', 'waiting').doNothing(),
      )
      .returning('id')
      .executeTakeFirst();
    if (inserted !== undefined) reads.push(inserted.id);
  }
  return reads;
}
