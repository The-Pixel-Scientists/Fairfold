// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Personal data in the funder's own warehouse (#368): the routes that read
// and make the choice, and what a send does with it. No choice means no.
// A choice is a row that never changes, with who made it, so the newest is
// in force and the rest are the record. Making one asks each feed to run, so
// a no takes the data out as soon as the worker gets to it, from a paused
// feed too, and the schedule keeps asking until a run has done it.

import { createHash } from 'node:crypto';

import type { DB } from '@pixel-scientists/db/generated/app';
import { sendJob, type JobSender } from '@pixel-scientists/db/jobs';
import {
  chooseWarehousePersonalData,
  getWarehousePersonalData,
  personalColumns,
  personalDataMessages,
  personalTableLabel,
  personalTableNames,
  personalTables,
  type ClassificationLookup,
  type PersonalContribution,
  type WarehousePersonalData,
} from '@pixel-scientists/domain/warehouse';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import { route, type Handler } from '../../routes/register.ts';
import { AS_SHIPPED, takeTurns, type LastChange } from '../../routes/stale.ts';
import { memberNames } from '../members/names.ts';
import { warehouseFeedQueue } from './feeds/jobs.ts';
import { feedTables } from './feeds/run.ts';
import type { PublishedTable } from './publish.ts';

/** How many choices the page lists. */
const LISTED = 20;

const choiceTables = (tx: TenantTransaction) =>
  tx.$extendTables<Pick<DB, 'app.warehouse_personal_choice'>>();

const newestChoices = (tx: TenantTransaction) =>
  choiceTables(tx)
    .selectFrom('app.warehouse_personal_choice')
    .select(['id', 'allowed', 'chosen_by', 'chosen_at'])
    .orderBy('chosen_at', 'desc')
    .orderBy('id', 'desc');

/** Whether the funder's newest choice is to send personal data. No choice is no. */
export async function personalDataAllowed(tx: TenantTransaction): Promise<boolean> {
  return (await newestChoices(tx).limit(1).executeTakeFirst())?.allowed ?? false;
}

/** The personal tables with no rows, which a feed sends to take out what it sent before. */
export function emptyPersonalTables(classification: ClassificationLookup): PublishedTable[] {
  return personalTableNames.map((table) => ({
    table,
    name: personalTableLabel(table),
    key: personalTables[table].key,
    columns: personalColumns(table, classification),
    rows: [],
  }));
}

/**
 * The personal tables as they stand now, or none unless the funder has
 * chosen to send them. Nothing is read before the choice is.
 */
export async function readPersonalTables(
  tx: TenantTransaction,
  contribution: PersonalContribution<TenantTransaction> | undefined,
  classification: ClassificationLookup,
): Promise<PublishedTable[]> {
  if (contribution === undefined || !(await personalDataAllowed(tx))) return [];
  const published: PublishedTable[] = [];
  for (const table of emptyPersonalTables(classification)) {
    const read = contribution[table.table as keyof typeof personalTables];
    const rows = (await read(tx)) as readonly Readonly<Record<string, string | null>>[];
    published.push({
      ...table,
      rows: rows.map((row) => table.columns.map(({ name }) => row[name] ?? null)),
    });
  }
  return published;
}

/** What tells one send's personal data from the next's; null for none. */
export function personalDigest(tables: readonly PublishedTable[]): string | null {
  if (tables.length === 0) return null;
  return createHash('sha256')
    .update(JSON.stringify(tables.map(({ name, columns, rows }) => [name, columns, rows])))
    .digest('hex');
}

/**
 * Whether a feed's destination may still hold personal data the funder has
 * since said no to: a run sent some, or failed part of the way while it
 * might have been sending some, and no run without any has worked since.
 */
export async function owesClearing(tx: TenantTransaction, feedId: string): Promise<boolean> {
  const newest = await newestChoices(tx).limit(1).executeTakeFirst();
  if (newest === undefined || newest.allowed) return false;
  const { first } = await choiceTables(tx)
    .selectFrom('app.warehouse_personal_choice')
    .select((eb) => eb.fn.min('chosen_at').as('first'))
    .executeTakeFirstOrThrow();
  const run = await feedTables(tx)
    .selectFrom('app.warehouse_run as run')
    .select('run.id')
    .where('run.feed_id', '=', feedId)
    .where((eb) =>
      eb.or([
        eb('run.personal_digest', 'is not', null),
        eb.and([
          eb('run.status', '=', 'failed'),
          eb('run.requested_at', '<', newest.chosen_at),
          eb('run.finished_at', '>', first),
        ]),
      ]),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('app.warehouse_run as since')
            .select('since.id')
            .whereRef('since.feed_id', '=', 'run.feed_id')
            .where('since.status', '=', 'succeeded')
            .where('since.personal_digest', 'is', null)
            .whereRef('since.finished_at', '>', 'run.finished_at'),
        ),
      ),
    )
    .limit(1)
    .executeTakeFirst();
  return run !== undefined;
}

async function shape(tx: TenantTransaction): Promise<WarehousePersonalData> {
  const choices = await newestChoices(tx).limit(LISTED).execute();
  const names = await memberNames(
    tx,
    choices.map(({ chosen_by }) => chosen_by),
  );
  return {
    allowed: choices[0]?.allowed ?? false,
    updatedAt: new Date(choices[0]?.chosen_at ?? AS_SHIPPED).toISOString(),
    choices: choices.map(({ id, allowed, chosen_by, chosen_at }) => ({
      id,
      allowed,
      by: names.get(chosen_by) ?? null,
      at: new Date(chosen_at).toISOString(),
    })),
  };
}

/** The newest choice, one person choosing at a time. None yet is as shipped. */
const choiceChange: { lastChange: LastChange } = {
  lastChange: async (tx) => {
    await takeTurns(tx, 'warehouse_personal_choice');
    const newest = await newestChoices(tx).limit(1).executeTakeFirst();
    return newest === undefined ? AS_SHIPPED : new Date(newest.chosen_at);
  },
};

export function warehousePersonalRouteList(deps: { readonly jobs: JobSender }) {
  const get: Handler<typeof getWarehousePersonalData> = ({ tx }) => shape(tx);

  const choose: Handler<typeof chooseWarehousePersonalData> = async ({ tx, context, input }) => {
    const { allowed } = input.body;
    const before = await personalDataAllowed(tx);
    if (before === allowed) {
      throw new ApiError(409, personalDataMessages.same, { reason: 'same_choice' });
    }
    const by = context.membership.id;
    await choiceTables(tx)
      .insertInto('app.warehouse_personal_choice')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        allowed,
        chosen_by: by,
      }))
      .execute();
    await context.audit.record({
      action: allowed
        ? 'platform.warehouse_personal_data.turned_on'
        : 'platform.warehouse_personal_data.turned_off',
      entityId: context.session.tenant,
      changes: { 'app.warehouse_personal_choice.allowed': { before, after: allowed } },
    });

    // A paused feed stays quiet about a yes, but a no still has to reach it.
    let feeds = feedTables(tx)
      .selectFrom('app.warehouse_feed')
      .select('id')
      .where('archived_at', 'is', null);
    if (allowed) feeds = feeds.where('schedule', '!=', 'paused');
    for (const feed of await feeds.execute()) {
      const run = await feedTables(tx)
        .insertInto('app.warehouse_run')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          feed_id: feed.id,
          reason: 'manual',
          requested_by: by,
        }))
        // A run already waiting reads the choice when it starts. One that has
        // started and read the old answer is followed up by the schedule.
        .onConflict((oc) =>
          oc.columns(['tenant_id', 'feed_id']).where('status', '=', 'waiting').doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (run === undefined) continue;
      await sendJob(
        tx,
        warehouseFeedQueue,
        { run: run.id },
        { sender: deps.jobs, requestId: context.requestId, causingUserId: by },
        { singletonOn: ['run'] },
      );
    }
    return shape(tx);
  };

  return [
    route(getWarehousePersonalData, get),
    route(chooseWarehousePersonalData, choose, choiceChange),
  ];
}
