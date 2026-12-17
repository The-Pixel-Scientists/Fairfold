// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One run of a warehouse feed, in the worker (ADR 0061). Under the tenant's
// warehouse lock it reads the modules' rows as app_warehouse, keeps a version
// of each change as app_worker, then publishes what changed since the last
// run that worked and hands it to the feed's writer. A run that fails for a
// reason outside Fairfold, or any other, is finished `failed` with a code,
// and what it kept stays kept, so the next run sends it.
//
// The run sends everything again when the feed's destination (generation)
// or the model version has changed since the last run that worked. With no
// change since, it finishes without calling the destination at all.

import { classification } from '@pixel-scientists/db/classification';
import { asWarehouseReader } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/app';
import {
  bigQueryTargetSchema,
  keepsHistory,
  postgresTargetSchema,
  warehouseModelVersion,
  warehouseTableNames,
  type FeedProblem,
  type WarehouseTableName,
} from '@pixel-scientists/domain/warehouse';

import type { TenantTransaction } from '../../../database.ts';
import type { Resolve } from '../../../outbound/connect.ts';
import { settingsTables } from '../../settings/tables.ts';
import { capture, lockWarehouse, readTables, type Version } from '../history.ts';
import { publishTables, readAllVersions, switchedOn, type Contribution } from '../snapshot.ts';
import { bigQueryWriter, type ServiceAccountKey } from './bigquery.ts';
import { postgresWriter } from './postgres.ts';
import { MissingFeedKey, openCredential, type FeedKeys } from './seal.ts';
import { FeedFailure, type FeedWriter } from './writer.ts';
import type { connectOutside } from '@pixel-scientists/db/outside';

export const feedTables = (tx: TenantTransaction) =>
  tx.$extendTables<Pick<DB, 'app.warehouse_feed' | 'app.warehouse_run'>>();

export interface FeedRunDependencies {
  readonly contributions: readonly Contribution[];
  /** The sealing keys, from TPS_WAREHOUSE_SECRET; undefined when it is not set. */
  readonly keys: FeedKeys | undefined;
  readonly hostingIdentity: boolean;
  readonly privateNetwork: boolean;
  readonly fetch: typeof fetch;
  readonly metadataFetch: typeof fetch;
  readonly resolve?: Resolve;
  readonly connect?: typeof connectOutside;
  readonly now?: () => Date;
  /** For tests: the writer, in place of the feed's own. */
  readonly writer?: (feed: FeedRow, credential: string | null) => FeedWriter;
  readonly sleep?: (millis: number) => Promise<void>;
}

export interface FeedRow {
  readonly id: string;
  readonly kind: string;
  readonly target: unknown;
  readonly credential: string;
  readonly sealed_credential: Buffer | null;
  readonly key_version: number | null;
  readonly generation: number;
  readonly archived_at: Date | null;
}

function writerFor(
  deps: FeedRunDependencies,
  tx: TenantTransaction,
  feed: FeedRow,
  credential: string | null,
): FeedWriter {
  if (deps.writer !== undefined) return deps.writer(feed, credential);
  const idle = async () => {
    await tx.selectNoFrom((eb) => eb.val(1).as('awake')).execute();
  };
  if (feed.kind === 'bigquery') {
    if (feed.credential === 'hosting' && !deps.hostingIdentity) {
      throw new FeedFailure('no_hosting_identity');
    }
    let key: ServiceAccountKey | undefined;
    if (feed.credential === 'key') {
      try {
        key = JSON.parse(credential ?? '') as ServiceAccountKey;
      } catch {
        throw new FeedFailure('signed_out');
      }
    }
    return bigQueryWriter({
      target: bigQueryTargetSchema.parse(feed.target),
      credential: key === undefined ? { kind: 'hosting' } : { kind: 'key', key },
      fetch: deps.fetch,
      metadataFetch: deps.metadataFetch,
      idle,
      ...(deps.now === undefined ? {} : { now: deps.now }),
      ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
    });
  }
  return postgresWriter({
    target: postgresTargetSchema.parse(feed.target),
    password: credential ?? '',
    privateNetwork: deps.privateNetwork,
    ...(deps.resolve === undefined ? {} : { resolve: deps.resolve }),
    ...(deps.connect === undefined ? {} : { connect: deps.connect }),
  });
}

function openFeedCredential(
  deps: FeedRunDependencies,
  tenantId: string,
  feed: FeedRow,
): string | null {
  if (feed.credential === 'hosting') return null;
  if (deps.keys === undefined || feed.sealed_credential === null || feed.key_version === null) {
    throw new FeedFailure('no_secret');
  }
  try {
    return openCredential(
      deps.keys,
      { tenantId, feedId: feed.id },
      Buffer.from(feed.sealed_credential),
      feed.key_version,
    );
  } catch (error) {
    if (error instanceof MissingFeedKey || error instanceof Error) {
      throw new FeedFailure('no_secret');
    }
    throw error;
  }
}

/** The versions changed after `after`, for each table that keeps history. */
function changedSince(
  all: ReadonlyMap<WarehouseTableName, readonly Version[]>,
  after: bigint,
): { send: Map<WarehouseTableName, Version[]>; through: bigint; changed: number } {
  const send = new Map<WarehouseTableName, Version[]>();
  let through = after;
  let changed = 0;
  for (const name of warehouseTableNames) {
    if (!keepsHistory(name)) continue;
    const versions = (all.get(name) ?? []).filter((version) => BigInt(version.changeSeq) > after);
    for (const version of versions) {
      const seq = BigInt(version.changeSeq);
      if (seq > through) through = seq;
    }
    changed += versions.length;
    send.set(name, versions);
  }
  return { send, through, changed };
}

export type RunOutcome = 'missing' | 'done';

/** Runs the waiting run `runId`; a run already finished, or not found, is left alone. */
export async function runFeed(
  tx: TenantTransaction,
  deps: FeedRunDependencies,
  runId: string,
): Promise<RunOutcome> {
  const tables = feedTables(tx);
  const run = await tables
    .selectFrom('app.warehouse_run')
    .select(['id', 'feed_id', 'status', 'tenant_id'])
    .where('id', '=', runId)
    .forUpdate()
    .executeTakeFirst();
  if (run === undefined) return 'missing';
  if (run.status !== 'waiting') return 'done';
  const feed = await tables
    .selectFrom('app.warehouse_feed')
    .select([
      'id',
      'kind',
      'target',
      'credential',
      'sealed_credential',
      'key_version',
      'generation',
      'archived_at',
    ])
    .where('id', '=', run.feed_id)
    .executeTakeFirstOrThrow();
  const now = deps.now ?? (() => new Date());

  const fail = async (problem: FeedProblem) => {
    await tables
      .updateTable('app.warehouse_run')
      .set({ status: 'failed', finished_at: now(), problem })
      .where('id', '=', run.id)
      .execute();
  };
  if (feed.archived_at !== null) {
    await fail('archived');
    return 'done';
  }

  // Keep what changed: read as app_warehouse, write versions as app_worker.
  await lockWarehouse(tx, run.tenant_id);
  const { tenant, rows } = await asWarehouseReader(tx, async (reader) => {
    const settings = await settingsTables(reader)
      .selectFrom('app.tenant')
      .select(['timezone', 'fiscal_year_start_month'])
      .where('id', '=', run.tenant_id)
      .executeTakeFirstOrThrow();
    const calendar = {
      timezone: settings.timezone,
      fiscalYearStartMonth: settings.fiscal_year_start_month,
    };
    const contributions = await switchedOn(reader, deps.contributions);
    return { tenant: calendar, rows: await readTables(reader, contributions, calendar) };
  });
  const at = now();
  await capture(tx, { tenantId: run.tenant_id, tables: rows, classification, now: at });

  const last = await tables
    .selectFrom('app.warehouse_run')
    .select(['sent_through', 'generation', 'model_version'])
    .where('feed_id', '=', feed.id)
    .where('status', '=', 'succeeded')
    .orderBy('finished_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  const whole =
    last === undefined ||
    last.generation !== feed.generation ||
    last.model_version !== warehouseModelVersion;
  const from = whole ? 0n : BigInt(last.sent_through ?? '0');

  const all = await readAllVersions(tx);
  const { send, through, changed } = changedSince(all, from);
  const succeed = async (rowCount: number) => {
    await tables
      .updateTable('app.warehouse_run')
      .set({
        status: 'succeeded',
        finished_at: now(),
        row_count: rowCount,
        whole,
        sent_from: from.toString(),
        sent_through: through.toString(),
        generation: feed.generation,
        model_version: warehouseModelVersion,
      })
      .where('id', '=', run.id)
      .execute();
  };
  if (!whole && changed === 0) {
    await succeed(0);
    return 'done';
  }

  const published = publishTables({ all, send, tenant, classification });
  try {
    const credential = openFeedCredential(deps, run.tenant_id, feed);
    await writerFor(deps, tx, feed, credential).write({
      tables: published,
      whole,
      modelVersion: warehouseModelVersion,
      sentThrough: through.toString(),
      sentAt: at,
    });
  } catch (error) {
    await fail(error instanceof FeedFailure ? error.problem : 'internal');
    return 'done';
  }
  await succeed(published.reduce((sum, table) => sum + table.rows.length, 0));
  return 'done';
}

/** How long after a run starts the schedule asks for the next one. */
const SPACING_MILLIS = { hourly: 50 * 60_000, daily: 23 * 60 * 60_000 + 50 * 60_000 } as const;

/**
 * The tenant's feeds that are due, each given a waiting run, whose ids are
 * returned for the caller to queue. A feed with a run waiting already, a
 * paused feed and an archived one are left alone.
 */
export async function scheduleRuns(tx: TenantTransaction, now: Date): Promise<string[]> {
  const tables = feedTables(tx);
  const feeds = await tables
    .selectFrom('app.warehouse_feed')
    .select(['id', 'schedule'])
    .where('archived_at', 'is', null)
    .where('schedule', '!=', 'paused')
    .execute();
  const runs: string[] = [];
  for (const feed of feeds) {
    const spacing = SPACING_MILLIS[feed.schedule as keyof typeof SPACING_MILLIS];
    const latest = await tables
      .selectFrom('app.warehouse_run')
      .select(['status', 'requested_at'])
      .where('feed_id', '=', feed.id)
      .orderBy('requested_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (latest?.status === 'waiting') continue;
    if (latest !== undefined && now.getTime() - new Date(latest.requested_at).getTime() < spacing) {
      continue;
    }
    const inserted = await tables
      .insertInto('app.warehouse_run')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        feed_id: feed.id,
        reason: 'schedule',
      }))
      .onConflict((oc) =>
        oc.columns(['tenant_id', 'feed_id']).where('status', '=', 'waiting').doNothing(),
      )
      .returning('id')
      .executeTakeFirst();
    if (inserted !== undefined) runs.push(inserted.id);
  }
  return runs;
}
