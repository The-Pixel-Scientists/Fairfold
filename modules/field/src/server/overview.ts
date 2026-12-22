// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's first page: what a member has coming up, the clashes they
// may settle, their phones, and 12 months of sends. The figures count
// everyone's sends for a member who oversees them and their own otherwise,
// and only kinds the member may read.

import type { FieldOverview } from '../contracts/index.ts';
import {
  fieldDb,
  type Args,
  type FieldContext,
  type FieldDependencies,
  type Tx,
} from './context.ts';
import { workFor } from './packets.ts';
import { reachOf } from './reach.ts';
import { oversees } from './submissions.ts';

const MONTHS = 12;
const SHOWN = 5;

/** The last 12 months as `YYYY-MM`, oldest first, ending with the one `now` is in. */
export function lastMonths(zone: string, now: Date): string[] {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  const year = part('year');
  const month = part('month');
  return Array.from({ length: MONTHS }, (_, index) => {
    const at = new Date(Date.UTC(year, month - MONTHS + index, 1));
    return at.toISOString().slice(0, 7);
  });
}

export function overviewHandlers<Context extends FieldContext>(deps: FieldDependencies<Context>) {
  async function sends(tx: Tx, context: Context, kinds: readonly string[], zone: string) {
    const db = fieldDb(tx);
    let mine = db.selectFrom('field.submission').where('record_kind', 'in', [...kinds]);
    if (!oversees(context)) mine = mine.where('membership_id', '=', context.membership.id);
    const { waiting } = await mine
      .where('status', '=', 'waiting')
      .select((eb) => eb.cast<number>(eb.fn.countAll(), 'integer').as('waiting'))
      .executeTakeFirstOrThrow();
    const months = lastMonths(zone, new Date());
    const recent = mine.where((eb) =>
      eb(
        eb.fn('timezone', [eb.val(zone), 'created_at']),
        '>=',
        eb.cast(eb.val(`${months[0] ?? ''}-01`), 'timestamp'),
      ),
    );
    const counted = await recent
      .select((eb) => [
        eb
          .fn<string>('to_char', [
            eb.fn('timezone', [eb.val(zone), 'created_at']),
            eb.val('YYYY-MM'),
          ])
          .as('month'),
        eb.cast<number>(eb.fn.countAll(), 'integer').as('sent'),
        eb
          .cast<number>(
            eb.fn.countAll().filterWhere(eb.fn('cardinality', ['clashed']), '>', 0),
            'integer',
          )
          .as('clashed'),
        eb.cast<number>(eb.fn.sum('photo_count'), 'integer').as('photos'),
      ])
      .groupBy('month')
      .execute();
    const byMonth = new Map(counted.map((row) => [row.month, row]));
    // The middle of the latest 5,000 is as good as the middle of all of them.
    const times = await recent
      .select(['captured_at', 'created_at'])
      .orderBy('created_at', 'desc')
      .limit(5000)
      .execute();
    const minutes = times
      .map((row) => Math.max(0, row.created_at.getTime() - row.captured_at.getTime()) / 60_000)
      .sort((a, b) => a - b);
    return {
      waiting,
      months: months.map((month) => ({
        month,
        sent: byMonth.get(month)?.sent ?? 0,
        clashed: byMonth.get(month)?.clashed ?? 0,
        photos: byMonth.get(month)?.photos ?? 0,
      })),
      middleMinutes:
        minutes.length === 0 ? null : Math.round(minutes[Math.floor(minutes.length / 2)] ?? 0),
    };
  }

  async function getFieldOverview({ tx, context }: Args<Context, unknown>): Promise<FieldOverview> {
    const { sources } = await reachOf(deps, tx, context);
    const zone = await deps.timeZone(tx);
    const work = await workFor(deps, tx, context);
    const figures =
      sources.size === 0
        ? {
            waiting: 0,
            months: lastMonths(zone, new Date()).map((month) => ({
              month,
              sent: 0,
              clashed: 0,
              photos: 0,
            })),
            middleMinutes: null,
          }
        : await sends(tx, context, [...sources.keys()], zone);
    const db = fieldDb(tx);
    const { phones } = await db
      .selectFrom('field.device')
      .where('membership_id', '=', context.membership.id)
      .where('stopped_at', 'is', null)
      .select((eb) => eb.cast<number>(eb.fn.countAll(), 'integer').as('phones'))
      .executeTakeFirstOrThrow();
    const { out } = await db
      .selectFrom('field.packet as p')
      .innerJoin('field.device as d', 'd.id', 'p.device_id')
      .where('p.membership_id', '=', context.membership.id)
      .where('p.closed_at', 'is', null)
      .where('d.stopped_at', 'is', null)
      .where((eb) => eb('p.expires_at', '>', eb.fn<Date>('now', [])))
      .select((eb) => eb.cast<number>(eb.fn.countAll(), 'integer').as('out'))
      .executeTakeFirstOrThrow();
    return {
      upcoming: work.slice(0, SHOWN),
      upcomingCount: work.length,
      waitingCount: figures.waiting,
      phoneCount: phones,
      recordsOut: out,
      whose: oversees(context) ? 'everyone' : 'mine',
      months: figures.months,
      middleMinutes: figures.middleMinutes,
    };
  }

  return { getFieldOverview };
}
