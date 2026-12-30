// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One run of a warehouse feed, in the worker (ADR 0061). Under the tenant's
// warehouse lock it reads the rows of the tools whose records changed since
// the tenant's last run (ADR 0085) as app_warehouse, keeps a version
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
import type { ModuleId } from '@pixel-scientists/domain/platform';
import {
  bigQueryTargetSchema,
  postgresTargetSchema,
  warehouseModelVersion,
  type FeedProblem,
  type PersonalContribution,
  type WarehouseTableName,
} from '@pixel-scientists/domain/warehouse';

import type { TenantTransaction } from '../../../database.ts';
import type { Resolve } from '../../../outbound/connect.ts';
import { settingsTables } from '../../settings/tables.ts';
import { capture, lockWarehouse, readTables, type Version } from '../history.ts';
import {
  emptyPersonalTables,
  owesClearing,
  personalDigest,
  readPersonalTables,
} from '../personal.ts';
import {
  publishTables,
  readAllVersions,
  readReferencedVersions,
  switchedOn,
  type Contribution,
} from '../snapshot.ts';
import { bigQueryWriter, type BigQueryOptions, type ServiceAccountKey } from './bigquery.ts';
import { actionsBetween, FULL_READ_MILLIS, SETTLE_MILLIS, toolsTouched } from './changes.ts';
import { postgresWriter, type PostgresOptions } from './postgres.ts';
import { openCredential, type FeedKeys } from './seal.ts';
import { FeedFailure, type FeedWriter } from './writer.ts';
import type { connectOutside } from '@pixel-scientists/db/outside';

export const feedTables = (tx: TenantTransaction) =>
  tx.$extendTables<Pick<DB, 'app.warehouse_feed' | 'app.warehouse_run'>>();

export interface FeedRunDependencies {
  readonly contributions: readonly Contribution[];
  /** Read only once the funder has chosen to send personal data. */
  readonly personal?: PersonalContribution<TenantTransaction>;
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

export const feedRowColumns = [
  'id',
  'kind',
  'target',
  'credential',
  'sealed_credential',
  'key_version',
  'generation',
  'archived_at',
] as const;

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

/** What reaching a feed's warehouse takes, for its writer and for a reader (ADR 0130). */
export type WarehouseReach =
  | { readonly kind: 'bigquery'; readonly options: BigQueryOptions }
  | { readonly kind: 'postgres'; readonly options: PostgresOptions };

export function reachWarehouse(
  deps: Omit<FeedRunDependencies, 'contributions'>,
  tx: TenantTransaction,
  feed: FeedRow,
  credential: string | null,
): WarehouseReach {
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
    return {
      kind: 'bigquery',
      options: {
        target: bigQueryTargetSchema.parse(feed.target),
        credential: key === undefined ? { kind: 'hosting' } : { kind: 'key', key },
        fetch: deps.fetch,
        metadataFetch: deps.metadataFetch,
        idle,
        ...(deps.now === undefined ? {} : { now: deps.now }),
        ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
      },
    };
  }
  return {
    kind: 'postgres',
    options: {
      target: postgresTargetSchema.parse(feed.target),
      password: credential ?? '',
      privateNetwork: deps.privateNetwork,
      ...(deps.resolve === undefined ? {} : { resolve: deps.resolve }),
      ...(deps.connect === undefined ? {} : { connect: deps.connect }),
    },
  };
}

function writerFor(
  deps: FeedRunDependencies,
  tx: TenantTransaction,
  feed: FeedRow,
  credential: string | null,
): FeedWriter {
  if (deps.writer !== undefined) return deps.writer(feed, credential);
  const reach = reachWarehouse(deps, tx, feed, credential);
  return reach.kind === 'bigquery' ? bigQueryWriter(reach.options) : postgresWriter(reach.options);
}

/** A feed's credential opened, or null for one that signs in as this server. */
export function openFeedCredential(
  deps: Pick<FeedRunDependencies, 'keys'>,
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
  } catch {
    throw new FeedFailure('no_secret');
  }
}

/** How many versions there are to send, and the last change number among them. */
function measure(
  send: ReadonlyMap<WarehouseTableName, readonly Version[]>,
  after: bigint,
): { through: bigint; changed: number } {
  let through = after;
  let changed = 0;
  for (const versions of send.values()) {
    for (const version of versions) {
      const seq = BigInt(version.changeSeq);
      if (seq > through) through = seq;
    }
    changed += versions.length;
  }
  return { through, changed };
}

/** What a run reads: every tool, or those an event since the last run touched. */
interface Reading {
  readonly through: Date;
  readonly tools: ReadonlySet<ModuleId> | 'every';
}

/** How far the tenant's runs have read the audit log: any of them, one feed's, or those that read every tool. */
async function readMark(
  tx: TenantTransaction,
  of: { readonly feed?: string; readonly all?: true },
): Promise<Date | undefined> {
  let query = feedTables(tx)
    .selectFrom('app.warehouse_run')
    .select('read_through')
    .where('read_through', 'is not', null);
  if (of.feed !== undefined) query = query.where('feed_id', '=', of.feed);
  if (of.all === true) query = query.where('read_all', '=', true);
  const row = await query.orderBy('read_through', 'desc').limit(1).executeTakeFirst();
  return row?.read_through ?? undefined;
}

/**
 * Works out which tools to read again. Runs of all the tenant's feeds keep
 * their versions in one place, so what matters is the last run of any of
 * them, whether or not what it kept was then sent.
 */
async function whatToRead(
  tx: TenantTransaction,
  contributions: readonly Contribution[],
  at: Date,
  everything: boolean,
): Promise<Reading> {
  const through = new Date(at.getTime() - SETTLE_MILLIS);
  if (everything) return { through, tools: 'every' };
  const last = await readMark(tx, {});
  const full = await readMark(tx, { all: true });
  if (
    last === undefined ||
    full === undefined ||
    through.getTime() - full.getTime() >= FULL_READ_MILLIS
  ) {
    return { through, tools: 'every' };
  }
  // Never go back: two runs close together read from the later mark.
  if (last >= through) return { through: last, tools: new Set() };
  return {
    through,
    tools: toolsTouched(await actionsBetween(tx, last, through), contributions),
  };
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
    .select(['id', 'feed_id', 'status', 'reason', 'tenant_id'])
    .where('id', '=', runId)
    .forUpdate()
    .executeTakeFirst();
  if (run === undefined) return 'missing';
  if (run.status !== 'waiting') return 'done';
  const feed = await tables
    .selectFrom('app.warehouse_feed')
    .select(feedRowColumns)
    .where('id', '=', run.feed_id)
    .executeTakeFirstOrThrow();
  const now = deps.now ?? (() => new Date());

  const fail = async (
    problem: FeedProblem,
    read: { read_through?: Date; read_all?: boolean; read_tools?: string[] } = {},
  ) => {
    await tables
      .updateTable('app.warehouse_run')
      .set({ status: 'failed', finished_at: now(), problem, ...read })
      .where('id', '=', run.id)
      .execute();
  };
  if (feed.archived_at !== null) {
    await fail('archived');
    return 'done';
  }

  const last = await tables
    .selectFrom('app.warehouse_run')
    .select(['sent_through', 'generation', 'model_version', 'personal_digest'])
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

  // Keep what changed: read as app_warehouse, write versions as app_worker.
  // A person who asks for a run gets every tool read again, whatever the
  // audit log says, and so does a destination that is sent everything.
  await lockWarehouse(tx, run.tenant_id);
  const at = now();
  const reading = await whatToRead(tx, deps.contributions, at, whole || run.reason === 'manual');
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
    const only = reading.tools === 'every' ? undefined : reading.tools;
    return { tenant: calendar, rows: await readTables(reader, contributions, calendar, only) };
  });
  await capture(tx, { tenantId: run.tenant_id, tables: rows, classification, now: at });

  const read = {
    read_through: reading.through,
    read_all: reading.tools === 'every',
    read_tools:
      reading.tools === 'every'
        ? [...new Set(deps.contributions.map(({ module }) => module))]
        : [...reading.tools],
  };

  const send = await readAllVersions(tx, whole ? {} : { after: from.toString() });
  const { through, changed } = measure(send, from);
  // Read as app_worker, since app_warehouse is the reader of what holds no
  // personal data, and never kept. What a new destination has is nothing.
  const people = await readPersonalTables(tx, deps.personal, classification);
  const digest = personalDigest(people);
  const lastDigest =
    last === undefined || last.generation !== feed.generation ? null : last.personal_digest;
  const clearing = await owesClearing(tx, feed.id);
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
        personal_digest: digest,
        ...read,
      })
      .where('id', '=', run.id)
      .execute();
  };
  if (!whole && changed === 0 && !clearing && digest === lastDigest) {
    await succeed(0);
    return 'done';
  }

  const published = [
    ...publishTables({
      all: whole ? send : await readReferencedVersions(tx),
      send,
      tenant,
      classification,
    }),
    ...(clearing ? emptyPersonalTables(classification) : people),
  ];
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
    await fail(error instanceof FeedFailure ? error.problem : 'internal', read);
    return 'done';
  }
  await succeed(published.reduce((sum, table) => sum + table.rows.length, 0));
  return 'done';
}

/**
 * How long after a run the schedule asks for the next one: a little under
 * the hour or the day, since the scan comes round every five minutes.
 */
export const SPACING_MILLIS = {
  hourly: 57 * 60_000,
  daily: 23 * 60 * 60_000 + 57 * 60_000,
} as const;

/**
 * How long a run may wait. Its job is tried within minutes and again if it
 * breaks; after this no job is coming, so the run is told as failed and the
 * feed can run again.
 */
export const GIVEN_UP_MILLIS = 60 * 60_000;

/** The least time between two runs of a feed that sends soon after a change. */
const CHANGES_SPACING_MILLIS = 4 * 60_000;

interface LatestRun {
  readonly status: string;
  readonly requested_at: Date;
}

/**
 * Why a feed should run now, or undefined when it should not. A feed that
 * sends soon after a change runs when an event since it last read touched a
 * tool the warehouse holds, and once a day regardless. After a run that
 * failed it waits the hour, so a warehouse that is down is not asked every
 * few minutes.
 */
async function reasonToRun(
  tx: TenantTransaction,
  contributions: readonly Contribution[],
  feed: { readonly id: string; readonly schedule: string },
  latest: LatestRun | undefined,
  now: Date,
): Promise<'schedule' | 'changes' | undefined> {
  if (latest === undefined) return 'schedule';
  const since = now.getTime() - latest.requested_at.getTime();
  if (feed.schedule !== 'changes') {
    return since >= SPACING_MILLIS[feed.schedule as keyof typeof SPACING_MILLIS]
      ? 'schedule'
      : undefined;
  }
  if (since >= SPACING_MILLIS.daily) return 'schedule';
  if (latest.status === 'failed') return since >= SPACING_MILLIS.hourly ? 'schedule' : undefined;
  if (since < CHANGES_SPACING_MILLIS) return undefined;
  const read = await readMark(tx, { feed: feed.id });
  if (read === undefined) return 'schedule';
  const touched = toolsTouched(
    await actionsBetween(tx, read, new Date(now.getTime() - SETTLE_MILLIS)),
    contributions,
  );
  return touched === 'every' || touched.size > 0 ? 'changes' : undefined;
}

/** 'schedule' while a feed owes its destination a clearing, trying again an hour after a run that failed. */
async function reasonToClear(
  tx: TenantTransaction,
  feedId: string,
  latest: LatestRun | undefined,
  now: Date,
): Promise<'schedule' | undefined> {
  if (latest === undefined) return undefined;
  const since = now.getTime() - latest.requested_at.getTime();
  const spacing = latest.status === 'failed' ? SPACING_MILLIS.hourly : CHANGES_SPACING_MILLIS;
  return since >= spacing && (await owesClearing(tx, feedId)) ? 'schedule' : undefined;
}

/**
 * The tenant's feeds that are due, each given a waiting run, whose ids are
 * returned for the caller to queue. A feed with a run waiting already, for
 * less than GIVEN_UP_MILLIS, is left alone, and so is an archived one, and a
 * paused one unless it still has to take out personal data the funder has
 * said no to.
 */
export async function scheduleRuns(
  tx: TenantTransaction,
  contributions: readonly Contribution[],
  now: Date,
): Promise<string[]> {
  const tables = feedTables(tx);
  const feeds = await tables
    .selectFrom('app.warehouse_feed')
    .select(['id', 'schedule'])
    .where('archived_at', 'is', null)
    .execute();
  const runs: string[] = [];
  for (const feed of feeds) {
    const latest = await tables
      .selectFrom('app.warehouse_run')
      .select(['id', 'status', 'requested_at'])
      .where('feed_id', '=', feed.id)
      .orderBy('requested_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (latest?.status === 'waiting') {
      if (now.getTime() - latest.requested_at.getTime() < GIVEN_UP_MILLIS) continue;
      await tables
        .updateTable('app.warehouse_run')
        .set({ status: 'failed', finished_at: now, problem: 'internal' })
        .where('id', '=', latest.id)
        .where('status', '=', 'waiting')
        .execute();
    }
    const reason =
      (feed.schedule === 'paused'
        ? undefined
        : await reasonToRun(tx, contributions, feed, latest, now)) ??
      (await reasonToClear(tx, feed.id, latest, now));
    if (reason === undefined) continue;
    const inserted = await tables
      .insertInto('app.warehouse_run')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        feed_id: feed.id,
        reason,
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
