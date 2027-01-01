// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The routes for sources of figures (ADR 0130). The policy has checked
// `platform.warehouse_feeds.manage`, and a recent sign-in for each change.
// Setting a source up or changing it asks for a read at once, which the
// worker makes, so the person sees whether the table is right. Archiving one
// takes its figures off every record. Audit events carry its name, table and
// schedule and which parts changed, never a figure. What the figures were set
// up as before is kept beside the event (ADR 0141).

import { sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import {
  choiceKey,
  figureKey,
  readFigures,
  type Figure,
  type FigureRecord,
} from '@pixel-scientists/domain/platform';
import {
  archiveWarehouseSource,
  changeWarehouseSource,
  createWarehouseSource,
  leftOutSchema,
  listWarehouseSourceReads,
  listWarehouseSources,
  MAX_SOURCES,
  readWarehouseSource,
  sourceMessages,
  type ChangeSource,
  type SourceProblem,
  type SourceRead,
  type SourceSchedule,
  type WarehouseSource,
} from '@pixel-scientists/domain/warehouse';

import type { TenantTransaction } from '../../../database.ts';
import { ApiError } from '../../../problems.ts';
import { route, type Handler } from '../../../routes/register.ts';
import { changeOf } from '../../../routes/stale.ts';
import { readStored } from '../../settings/fields.ts';
import { warehouseReadQueue } from '../feeds/jobs.ts';
import { sourceTables } from './read.ts';

export interface SourceRouteDependencies {
  readonly jobs: JobSender;
}

const sourceColumns = [
  'id',
  'feed_id',
  'name',
  'record',
  'table_name',
  'id_column',
  'date_column',
  'figures',
  'schedule',
  'archived_at',
  'updated_at',
] as const;

const readColumns = [
  'id',
  'source_id',
  'reason',
  'status',
  'requested_at',
  'finished_at',
  'row_count',
  'record_count',
  'changed_count',
  'left_out',
  'problem',
] as const;

const iso = (value: Date | string): string => new Date(value).toISOString();
const isoOrNull = (value: Date | string | null): string | null =>
  value === null ? null : iso(value);

const find = async (tx: TenantTransaction, id: string, lock = false) => {
  const query = sourceTables(tx)
    .selectFrom('app.warehouse_source')
    .select(sourceColumns)
    .where('id', '=', id);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  if (row === undefined) throw notFound();
  return row;
};

type SourceRow = Awaited<ReturnType<typeof find>>;

const readsOf = (tx: TenantTransaction, sourceId: string, limit: number) =>
  sourceTables(tx)
    .selectFrom('app.warehouse_read')
    .select(readColumns)
    .where('source_id', '=', sourceId)
    .orderBy('requested_at', 'desc')
    .orderBy('id', 'desc')
    .limit(limit)
    .execute();

type ReadRow = Awaited<ReturnType<typeof readsOf>>[number];

function readShape(row: ReadRow): SourceRead {
  const leftOut = leftOutSchema.safeParse(row.left_out);
  return {
    id: row.id,
    reason: row.reason as SourceRead['reason'],
    status: row.status as SourceRead['status'],
    requestedAt: iso(row.requested_at),
    finishedAt: isoOrNull(row.finished_at),
    found:
      row.row_count === null || !leftOut.success
        ? null
        : {
            rows: row.row_count,
            records: row.record_count ?? 0,
            changed: row.changed_count ?? 0,
            leftOut: leftOut.data,
          },
    problem: row.problem as SourceProblem | null,
  };
}

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

async function shape(tx: TenantTransaction, row: SourceRow): Promise<WarehouseSource> {
  const [last] = await readsOf(tx, row.id, 1);
  const worked = await sourceTables(tx)
    .selectFrom('app.warehouse_read')
    .select('finished_at')
    .where('source_id', '=', row.id)
    .where('status', '=', 'succeeded')
    .orderBy('finished_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  return {
    id: row.id,
    feedId: row.feed_id,
    name: row.name,
    record: row.record as FigureRecord,
    table: row.table_name,
    idColumn: row.id_column,
    dateColumn: row.date_column,
    figures: readFigures(row.figures),
    schedule: row.schedule as SourceSchedule,
    archived: row.archived_at !== null,
    lastRead: last === undefined ? null : readShape(last),
    lastWorked: isoOrNull(worked?.finished_at ?? null),
    updatedAt: iso(row.updated_at),
  };
}

/**
 * The figures to keep, each with its key. A column the source had before
 * keeps its key, and so does a choice, so a segment or a saved filter that
 * uses one goes on working after its label changes. A new key is unlike any
 * the funder's own fields or other sources use.
 */
async function withKeys(
  tx: TenantTransaction,
  tenant: string,
  sourceId: string | null,
  before: readonly Figure[],
  given: ChangeSource['figures'],
): Promise<Figure[]> {
  // The tenant's row is locked, so two sources, or a source and an own field,
  // saved at the same moment never take one key.
  const own = await readStored(tx, tenant, true);
  const others = await sourceTables(tx)
    .selectFrom('app.warehouse_source')
    .select(['id', 'figures'])
    .where('archived_at', 'is', null)
    .execute();
  const taken = new Set([
    ...own.map(({ key }) => key),
    ...others
      .filter(({ id }) => id !== sourceId)
      .flatMap(({ figures }) => readFigures(figures).map(({ key }) => key)),
    ...before.map(({ key }) => key),
  ]);
  const sameWords = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return given.map((figure) => {
    const was = before.find(({ column }) => sameWords(column, figure.column));
    const key = was?.key ?? figureKey(figure.column, taken);
    taken.add(key);
    const choices = new Set((was?.options ?? []).map((option) => option.key));
    return {
      ...figure,
      key,
      options: figure.options.map((option) => {
        const held = was?.options.find(({ label }) => sameWords(label, option.label));
        const choice = held?.key ?? choiceKey(option.label, choices);
        choices.add(choice);
        return { ...option, key: choice };
      }),
    };
  });
}

export function warehouseSourceRouteList(deps: SourceRouteDependencies) {
  /** Gives the source a waiting read and queues it, or answers undefined where one is waiting already. */
  async function ask(
    tx: TenantTransaction,
    context: { readonly requestId: string; readonly membership: { readonly id: string } },
    sourceId: string,
    reason: 'manual' | 'changed',
  ): Promise<ReadRow | undefined> {
    const inserted = await sourceTables(tx)
      .insertInto('app.warehouse_read')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        source_id: sourceId,
        reason,
        requested_by: context.membership.id,
      }))
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'source_id']).where('status', '=', 'waiting').doNothing(),
      )
      .returning(readColumns)
      .executeTakeFirst();
    if (inserted !== undefined) {
      await sendJob(
        tx,
        warehouseReadQueue,
        { read: inserted.id },
        { sender: deps.jobs, requestId: context.requestId, causingUserId: context.membership.id },
        { singletonOn: ['read'] },
      );
    }
    return inserted;
  }

  const list: Handler<typeof listWarehouseSources> = async ({ tx }) => {
    const rows = await sourceTables(tx)
      .selectFrom('app.warehouse_source')
      .select(sourceColumns)
      .orderBy('archived_at', (ob) => ob.desc().nullsFirst())
      .orderBy('created_at')
      .orderBy('id')
      .limit(100)
      .execute();
    const sources: WarehouseSource[] = [];
    for (const row of rows) sources.push(await shape(tx, row));
    return { sources };
  };

  const create: Handler<typeof createWarehouseSource> = async ({ tx, context, input }) => {
    const { body } = input;
    const feed = await sourceTables(tx)
      .selectFrom('app.warehouse_feed')
      .select('id')
      .where('id', '=', body.feedId)
      .where('archived_at', 'is', null)
      .executeTakeFirst();
    if (feed === undefined) {
      throw new ApiError(422, sourceMessages.noFeed, { reason: 'no_feed' });
    }
    const figures = await withKeys(tx, context.session.tenant, null, [], body.figures);
    const held = await sourceTables(tx)
      .selectFrom('app.warehouse_source')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('archived_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(held.count) >= MAX_SOURCES) {
      throw new ApiError(409, sourceMessages.full, { reason: 'sources_full' });
    }
    const by = context.membership.id;
    const row = await sourceTables(tx)
      .insertInto('app.warehouse_source')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        feed_id: feed.id,
        name: body.name,
        record: body.record,
        table_name: body.table,
        id_column: body.idColumn,
        date_column: body.dateColumn,
        figures: JSON.stringify(figures),
        schedule: body.schedule,
        created_by: by,
        updated_by: by,
      }))
      .returning(sourceColumns)
      .executeTakeFirstOrThrow();
    await ask(tx, context, row.id, 'changed');
    await context.audit.record({
      action: 'platform.warehouse_source.created',
      entityId: row.id,
      changes: {
        'app.warehouse_source.name': { after: row.name },
        'app.warehouse_source.record': { after: row.record },
        'app.warehouse_source.table_name': { after: row.table_name },
        'app.warehouse_source.schedule': { after: row.schedule },
        'app.warehouse_source.figures': {},
      },
    });
    return shape(tx, row);
  };

  const change: Handler<typeof changeWarehouseSource> = async ({ tx, context, input }) => {
    const before = await find(tx, input.params.sourceId, true);
    if (before.archived_at !== null) {
      throw new ApiError(409, sourceMessages.archived, { reason: 'source_archived' });
    }
    const { body } = input;
    const was = readFigures(before.figures);
    const figures = await withKeys(tx, context.session.tenant, before.id, was, body.figures);
    const row = await sourceTables(tx)
      .updateTable('app.warehouse_source')
      .set({
        name: body.name,
        table_name: body.table,
        id_column: body.idColumn,
        date_column: body.dateColumn,
        figures: JSON.stringify(figures),
        schedule: body.schedule,
        updated_by: context.membership.id,
      })
      .where('id', '=', before.id)
      .returning(sourceColumns)
      .executeTakeFirstOrThrow();
    await ask(tx, context, row.id, 'changed');
    const changes: Record<string, { before?: unknown; after?: unknown }> = {};
    for (const column of ['name', 'table_name', 'id_column', 'date_column', 'schedule'] as const) {
      if (before[column] !== row[column]) {
        changes[`app.warehouse_source.${column}`] = { before: before[column], after: row[column] };
      }
    }
    const reshaped = JSON.stringify(was) !== JSON.stringify(figures);
    if (reshaped) changes['app.warehouse_source.figures'] = {};
    await context.audit.record({
      action: 'platform.warehouse_source.changed',
      entityId: row.id,
      changes,
      earlier: reshaped ? { 'app.warehouse_source.figures': JSON.stringify(was) } : {},
    });
    return shape(tx, row);
  };

  const archive: Handler<typeof archiveWarehouseSource> = async ({ tx, context, input }) => {
    const before = await find(tx, input.params.sourceId, true);
    if (before.archived_at === null) await archiveSource(tx, context, before);
    return shape(tx, await find(tx, before.id));
  };

  const read: Handler<typeof readWarehouseSource> = async ({ tx, context, input }) => {
    const source = await find(tx, input.params.sourceId, true);
    if (source.archived_at !== null) {
      throw new ApiError(409, sourceMessages.archived, { reason: 'source_archived' });
    }
    const asked = await ask(tx, context, source.id, 'manual');
    if (asked === undefined) {
      throw new ApiError(409, sourceMessages.waiting, { reason: 'read_waiting' });
    }
    await context.audit.record({
      action: 'platform.warehouse_source.read_requested',
      entityId: source.id,
      changes: { 'app.warehouse_read.reason': { after: 'manual' } },
    });
    return readShape(asked);
  };

  const reads: Handler<typeof listWarehouseSourceReads> = async ({ tx, input }) => {
    const source = await find(tx, input.params.sourceId);
    return { reads: (await readsOf(tx, source.id, 50)).map(readShape) };
  };

  return [
    route(listWarehouseSources, list),
    route(createWarehouseSource, create, {
      // A repeated set-up answers the source it made, as it reads now.
      replay: async ({ tx, id }) => {
        if (id === null) throw notFound();
        return shape(tx, await find(tx, id));
      },
    }),
    route(changeWarehouseSource, change, changeOf('app.warehouse_source', 'sourceId')),
    route(archiveWarehouseSource, archive),
    route(readWarehouseSource, read),
    route(listWarehouseSourceReads, reads),
  ];
}

type ArchiveContext = Pick<
  Parameters<Handler<typeof archiveWarehouseSource>>[0]['context'],
  'audit' | 'membership'
>;

async function archiveSource(
  tx: TenantTransaction,
  context: ArchiveContext,
  source: { readonly id: string; readonly name: string },
): Promise<void> {
  await sourceTables(tx)
    .deleteFrom('app.warehouse_figure')
    .where('source_id', '=', source.id)
    .execute();
  await sourceTables(tx)
    .updateTable('app.warehouse_source')
    .set({
      archived_at: new Date(),
      archived_by: context.membership.id,
      updated_by: context.membership.id,
    })
    .where('id', '=', source.id)
    .execute();
  await context.audit.record({
    action: 'platform.warehouse_source.archived',
    entityId: source.id,
    changes: { 'app.warehouse_source.name': { before: source.name, after: source.name } },
  });
}

/** Archives every source read through a feed that is itself being archived: nothing could read them again. */
export async function archiveSourcesOf(
  tx: TenantTransaction,
  context: ArchiveContext,
  feedId: string,
): Promise<void> {
  const sources = await sourceTables(tx)
    .selectFrom('app.warehouse_source')
    .select(['id', 'name'])
    .where('feed_id', '=', feedId)
    .where('archived_at', 'is', null)
    .forUpdate()
    .execute();
  for (const source of sources) await archiveSource(tx, context, source);
}
