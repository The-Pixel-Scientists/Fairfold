// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The warehouse feed routes (#214, ADR 0061). The policy has checked
// `platform.warehouse_feeds.manage`, and a recent sign-in for each change.
// A key or password is sealed here and never read back: the API's role may
// not select it. Changing where a feed sends counts a new generation, so
// its next run sends everything to the new place. Archiving wipes the
// credential and stops the feed. A run asked for here waits for the worker.
// Audit events carry the feed's name, kind, credential type and schedule,
// never a destination's details or a credential. Where a feed sent before is
// kept beside the event (ADR 0141).

import { randomUUID } from 'node:crypto';

import { sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import type { ModuleId } from '@pixel-scientists/domain/platform';
import {
  archiveWarehouseFeed,
  changeWarehouseFeed,
  createWarehouseFeed,
  feedMessages,
  listWarehouseFeedRuns,
  listWarehouseFeeds,
  MAX_FEEDS,
  runWarehouseFeed,
  type ChangeFeed,
  type CreateFeed,
  type FeedProblem,
  type FeedRun,
  type WarehouseFeed,
} from '@pixel-scientists/domain/warehouse';

import type { TenantTransaction } from '../../../database.ts';
import { ApiError } from '../../../problems.ts';
import { route, type Handler } from '../../../routes/register.ts';
import { changeOf } from '../../../routes/stale.ts';
import { archiveSourcesOf } from '../sources/routes.ts';
import { warehouseFeedQueue } from './jobs.ts';
import { feedTables } from './run.ts';
import { sealCredential, type FeedKeys } from './seal.ts';

export interface FeedRouteDependencies {
  readonly jobs: JobSender;
  readonly keys: FeedKeys | undefined;
  readonly hostingIdentity: boolean;
  readonly privateNetwork: boolean;
}

const feedColumns = [
  'id',
  'name',
  'kind',
  'target',
  'credential',
  'schedule',
  'generation',
  'archived_at',
  'updated_at',
] as const;

const runColumns = [
  'id',
  'feed_id',
  'reason',
  'status',
  'requested_at',
  'finished_at',
  'row_count',
  'whole',
  'read_all',
  'read_tools',
  'problem',
] as const;

type FeedRecord = {
  id: string;
  name: string;
  kind: string;
  target: unknown;
  credential: string;
  schedule: string;
  generation: number;
  archived_at: Date | string | null;
  updated_at: Date | string;
};

type RunRecord = {
  id: string;
  feed_id: string;
  reason: string;
  status: string;
  requested_at: Date | string;
  finished_at: Date | string | null;
  row_count: number | null;
  whole: boolean | null;
  read_all: boolean | null;
  read_tools: string[] | null;
  problem: string | null;
};

/** A destination, a line for each part. It never holds a key or a password. */
const targetWords = (target: unknown): string =>
  Object.entries(target as Record<string, unknown>)
    .map(([part, value]) => `${part}: ${String(value)}`)
    .join('\n');

const iso = (value: Date | string): string => new Date(value).toISOString();

function runShape(row: RunRecord): FeedRun {
  return {
    id: row.id,
    reason: row.reason as FeedRun['reason'],
    status: row.status as FeedRun['status'],
    requestedAt: iso(row.requested_at),
    finishedAt: row.finished_at === null ? null : iso(row.finished_at),
    rows: row.row_count,
    whole: row.whole,
    read:
      row.read_all === null || row.read_tools === null
        ? null
        : { all: row.read_all, tools: row.read_tools as ModuleId[] },
    problem: row.problem as FeedProblem | null,
  };
}

function feedShape(row: FeedRecord, last: RunRecord | undefined, lastSent: RunRecord | undefined) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as WarehouseFeed['kind'],
    target: row.target as WarehouseFeed['target'],
    credential: row.credential as WarehouseFeed['credential'],
    schedule: row.schedule as WarehouseFeed['schedule'],
    archived: row.archived_at !== null,
    lastRun: last === undefined ? null : runShape(last),
    lastSent:
      lastSent?.finished_at === undefined || lastSent.finished_at === null
        ? null
        : iso(lastSent.finished_at),
    updatedAt: iso(row.updated_at),
  } satisfies WarehouseFeed;
}

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

async function latestRuns(tx: TenantTransaction, feedIds: readonly string[]) {
  const last = new Map<string, RunRecord>();
  const lastSent = new Map<string, RunRecord>();
  if (feedIds.length === 0) return { last, lastSent };
  const rows = await feedTables(tx)
    .selectFrom('app.warehouse_run')
    .select(runColumns)
    .where('feed_id', 'in', feedIds)
    .orderBy('requested_at', 'desc')
    .orderBy('id', 'desc')
    .limit(feedIds.length * 200)
    .execute();
  for (const row of rows) {
    if (!last.has(row.feed_id)) last.set(row.feed_id, row);
    if (row.status === 'succeeded' && !lastSent.has(row.feed_id)) lastSent.set(row.feed_id, row);
  }
  return { last, lastSent };
}

async function shapeOne(tx: TenantTransaction, row: FeedRecord): Promise<WarehouseFeed> {
  const { last, lastSent } = await latestRuns(tx, [row.id]);
  return feedShape(row, last.get(row.id), lastSent.get(row.id));
}

async function find(tx: TenantTransaction, id: string, lock = false): Promise<FeedRecord> {
  const query = feedTables(tx)
    .selectFrom('app.warehouse_feed')
    .select(feedColumns)
    .where('id', '=', id);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
  if (row === undefined) throw notFound();
  return row;
}

/** Refuses what this server cannot do: keep a credential, use its own identity, reach a private network. */
function checkAllowed(deps: FeedRouteDependencies, body: CreateFeed | ChangeFeed): void {
  const credential = body.credential;
  if (credential !== null && credential.kind !== 'hosting' && deps.keys === undefined) {
    throw new ApiError(409, feedMessages.noSecret, { reason: 'no_warehouse_secret' });
  }
  if (credential?.kind === 'hosting' && !deps.hostingIdentity) {
    throw new ApiError(409, feedMessages.noHosting, { reason: 'no_hosting_identity' });
  }
  if (body.kind === 'postgres' && !body.target.tls && !deps.privateNetwork) {
    throw new ApiError(422, feedMessages.plainTls, { reason: 'tls_required' });
  }
}

function secretOf(credential: CreateFeed['credential']): string | null {
  if (credential.kind === 'key') return credential.key;
  if (credential.kind === 'password') return credential.password;
  return null;
}

function sealFor(
  deps: FeedRouteDependencies,
  tenantId: string,
  feedId: string,
  credential: CreateFeed['credential'],
): { sealed_credential: Buffer | null; key_version: number | null } {
  const secret = secretOf(credential);
  if (secret === null) return { sealed_credential: null, key_version: null };
  if (deps.keys === undefined) {
    throw new ApiError(409, feedMessages.noSecret, { reason: 'no_warehouse_secret' });
  }
  const { sealed, keyVersion } = sealCredential(deps.keys, { tenantId, feedId }, secret);
  return { sealed_credential: sealed, key_version: keyVersion };
}

const sameTarget = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function warehouseFeedRouteList(deps: FeedRouteDependencies) {
  const list: Handler<typeof listWarehouseFeeds> = async ({ tx }) => {
    const rows = await feedTables(tx)
      .selectFrom('app.warehouse_feed')
      .select(feedColumns)
      .orderBy('archived_at', (ob) => ob.desc().nullsFirst())
      .orderBy('created_at')
      .orderBy('id')
      .limit(200)
      .execute();
    const { last, lastSent } = await latestRuns(
      tx,
      rows.map((row) => row.id),
    );
    return {
      feeds: rows.map((row) => feedShape(row, last.get(row.id), lastSent.get(row.id))),
      server: { credentials: deps.keys !== undefined, hostingIdentity: deps.hostingIdentity },
    };
  };

  const create: Handler<typeof createWarehouseFeed> = async ({ tx, context, input }) => {
    const body = input.body;
    checkAllowed(deps, body);
    const held = await feedTables(tx)
      .selectFrom('app.warehouse_feed')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('archived_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(held.count) >= MAX_FEEDS) {
      throw new ApiError(409, feedMessages.full, { reason: 'feeds_full' });
    }
    const by = context.membership.id;
    const id = randomUUID();
    const row = await feedTables(tx)
      .insertInto('app.warehouse_feed')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        id,
        name: body.name,
        kind: body.kind,
        target: JSON.stringify(body.target),
        credential: body.credential.kind,
        ...sealFor(deps, context.session.tenant, id, body.credential),
        schedule: body.schedule,
        created_by: by,
        updated_by: by,
      }))
      .returning(feedColumns)
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'platform.warehouse_feed.created',
      entityId: row.id,
      changes: {
        'app.warehouse_feed.name': { after: row.name },
        'app.warehouse_feed.kind': { after: row.kind },
        'app.warehouse_feed.credential': { after: row.credential },
        'app.warehouse_feed.schedule': { after: row.schedule },
      },
    });
    return shapeOne(tx, row);
  };

  const change: Handler<typeof changeWarehouseFeed> = async ({ tx, context, input }) => {
    const before = await find(tx, input.params.feedId, true);
    if (before.archived_at !== null) {
      throw new ApiError(409, feedMessages.archived, { reason: 'feed_archived' });
    }
    const body = input.body;
    if (body.kind !== before.kind) {
      throw new ApiError(422, 'A feed keeps its kind. Set up a new feed instead.', {
        reason: 'kind_fixed',
      });
    }
    checkAllowed(deps, body);
    const moved = !sameTarget(before.target, body.target);
    const credential = body.credential;
    const row = await feedTables(tx)
      .updateTable('app.warehouse_feed')
      .set({
        name: body.name,
        target: JSON.stringify(body.target),
        schedule: body.schedule,
        ...(credential === null
          ? {}
          : {
              credential: credential.kind,
              ...sealFor(deps, context.session.tenant, before.id, credential),
            }),
        ...(moved ? { generation: before.generation + 1 } : {}),
        updated_by: context.membership.id,
      })
      .where('id', '=', before.id)
      .returning(feedColumns)
      .executeTakeFirstOrThrow();
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    if (before.name !== row.name) {
      changes['app.warehouse_feed.name'] = { before: before.name, after: row.name };
    }
    if (before.schedule !== row.schedule) {
      changes['app.warehouse_feed.schedule'] = { before: before.schedule, after: row.schedule };
    }
    if (credential !== null) {
      changes['app.warehouse_feed.credential'] = {
        before: before.credential,
        after: row.credential,
      };
    }
    if (moved) {
      changes['app.warehouse_feed.generation'] = {
        before: before.generation,
        after: row.generation,
      };
    }
    await context.audit.record({
      action: 'platform.warehouse_feed.changed',
      entityId: row.id,
      changes,
      earlier: moved ? { 'app.warehouse_feed.target': targetWords(before.target) } : {},
    });
    return shapeOne(tx, row);
  };

  const archive: Handler<typeof archiveWarehouseFeed> = async ({ tx, context, input }) => {
    const before = await find(tx, input.params.feedId, true);
    if (before.archived_at !== null) return shapeOne(tx, before);
    await archiveSourcesOf(tx, context, before.id);
    const row = await feedTables(tx)
      .updateTable('app.warehouse_feed')
      .set({
        sealed_credential: null,
        key_version: null,
        archived_at: new Date(),
        archived_by: context.membership.id,
        updated_by: context.membership.id,
      })
      .where('id', '=', before.id)
      .returning(feedColumns)
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'platform.warehouse_feed.archived',
      entityId: row.id,
      changes: { 'app.warehouse_feed.name': { before: row.name, after: row.name } },
    });
    return shapeOne(tx, row);
  };

  const run: Handler<typeof runWarehouseFeed> = async ({ tx, context, input }) => {
    const feed = await find(tx, input.params.feedId, true);
    if (feed.archived_at !== null) {
      throw new ApiError(409, feedMessages.archived, { reason: 'feed_archived' });
    }
    const inserted = await feedTables(tx)
      .insertInto('app.warehouse_run')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        feed_id: feed.id,
        reason: 'manual',
        requested_by: context.membership.id,
      }))
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'feed_id']).where('status', '=', 'waiting').doNothing(),
      )
      .returning(runColumns)
      .executeTakeFirst();
    if (inserted === undefined) {
      throw new ApiError(409, feedMessages.waiting, { reason: 'run_waiting' });
    }
    await sendJob(
      tx,
      warehouseFeedQueue,
      { run: inserted.id },
      { sender: deps.jobs, requestId: context.requestId, causingUserId: context.membership.id },
      { singletonOn: ['run'] },
    );
    await context.audit.record({
      action: 'platform.warehouse_feed.run_requested',
      entityId: feed.id,
      changes: { 'app.warehouse_run.reason': { after: 'manual' } },
    });
    return runShape(inserted);
  };

  const runs: Handler<typeof listWarehouseFeedRuns> = async ({ tx, input }) => {
    const feed = await find(tx, input.params.feedId);
    const rows = await feedTables(tx)
      .selectFrom('app.warehouse_run')
      .select(runColumns)
      .where('feed_id', '=', feed.id)
      .orderBy('requested_at', 'desc')
      .orderBy('id', 'desc')
      .limit(50)
      .execute();
    return { runs: rows.map(runShape) };
  };

  return [
    route(listWarehouseFeeds, list),
    route(createWarehouseFeed, create, {
      // A repeated set-up answers the feed it made, as it reads now.
      replay: async ({ tx, id }) => {
        if (id === null) throw notFound();
        return shapeOne(tx, await find(tx, id));
      },
    }),
    route(changeWarehouseFeed, change, changeOf('app.warehouse_feed', 'feedId')),
    route(archiveWarehouseFeed, archive),
    route(runWarehouseFeed, run),
    route(listWarehouseFeedRuns, runs),
  ];
}
