// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How bids have gone. A bid counts as sent in the year it was sent, and as
// won or lost in the year the organisation heard, so a year's money won is
// what came in that year whenever it was asked for. Money is added up in the
// workspace's own currency, with a bid in another turned into it at today's rate.

import type { Figures, FiguresQuery, Tally } from '../contracts/index.ts';
import {
  daysBetween,
  finderDb,
  moneyIn,
  type Args,
  type FinderDependencies,
  type Tx,
} from './context.ts';
import { yearName, yearOf } from './years.ts';

/** One bid that has been sent, as the figures count it. */
export interface BidFact {
  readonly funder: { readonly id: string; readonly name: string };
  readonly reason: { readonly id: string; readonly name: string } | null;
  readonly ownerId: string;
  readonly state: string;
  /** Both in the workspace's own currency. */
  readonly askedMinor: number;
  readonly awardedMinor: number;
  readonly sentOn: string;
  readonly decidedOn: string | null;
}

/** Every bid that was sent to a funder, whatever became of it. */
export async function sentBids(
  tx: Tx,
  inOurs: (amount: string | null, currency: string) => number,
): Promise<BidFact[]> {
  const rows = await finderDb(tx)
    .selectFrom('finder.bid as b')
    .innerJoin('finder.funder as r', 'r.id', 'b.funder_id')
    .leftJoin('finder.choice as c', 'c.id', 'b.reason_id')
    .select((eb) => [
      'b.funder_id',
      'r.name as funder',
      'b.reason_id',
      'c.name as reason',
      'b.owner_id',
      'b.state',
      'b.currency',
      'b.asked_minor',
      'b.awarded_minor',
      eb.cast<string>('b.sent_on', 'text').as('sent_on'),
      eb.cast<string | null>('b.decided_on', 'text').as('decided_on'),
    ])
    .where('b.sent_on', 'is not', null)
    .execute();
  return rows.map((row) => ({
    funder: { id: row.funder_id, name: row.funder },
    reason: row.reason_id === null ? null : { id: row.reason_id, name: row.reason ?? '' },
    ownerId: row.owner_id,
    state: row.state,
    askedMinor: inOurs(row.asked_minor, row.currency),
    awardedMinor: inOurs(row.awarded_minor, row.currency),
    sentOn: row.sent_on,
    decidedOn: row.decided_on,
  }));
}

/** Bids added up between two days, both included. */
export function tally(bids: readonly BidFact[], within: (day: string) => boolean): Tally {
  let [sent, won, lost, askedMinor, wonMinor] = [0, 0, 0, 0, 0];
  for (const bid of bids) {
    if (within(bid.sentOn)) {
      sent += 1;
      askedMinor += bid.askedMinor;
    }
    if (bid.decidedOn === null || !within(bid.decidedOn)) continue;
    if (bid.state === 'won') {
      won += 1;
      wonMinor += bid.awardedMinor;
    }
    if (bid.state === 'lost') lost += 1;
  }
  const decided = won + lost;
  return {
    sent,
    won,
    lost,
    winRate: decided === 0 ? null : Math.round((won / decided) * 100),
    askedMinor,
    wonMinor,
  };
}

/** The middle one of some numbers, or null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : Math.round(((sorted[middle - 1] ?? 0) + upper) / 2);
}

/** How many years a page shows until somebody chooses others. */
const YEARS = 5;

export function figureHandlers(deps: FinderDependencies) {
  return {
    getFigures: async ({ tx, input }: Args<{ query: FiguresQuery }>): Promise<Figures> => {
      const { by = 'funder' } = input.query;
      const { yearStart } = await deps.books(tx);
      const { currency, minor, missingRates } = await moneyIn(deps, tx);
      const thisYear = yearOf(await deps.today(tx), yearStart);
      const bids = await sentBids(tx, minor);
      const first = Math.min(thisYear, ...bids.map(({ sentOn }) => yearOf(sentOn, yearStart)));
      const from = Math.min(
        input.query.from ?? Math.max(first, (input.query.to ?? thisYear) - YEARS + 1),
        input.query.to ?? thisYear,
      );
      const to = Math.max(input.query.to ?? thisYear, from);
      const inside = (day: string) => {
        const year = yearOf(day, yearStart);
        return year >= from && year <= to;
      };
      const counted = bids.filter(
        ({ sentOn, decidedOn }) => inside(sentOn) || (decidedOn !== null && inside(decidedOn)),
      );
      const names =
        by === 'owner'
          ? await deps.members(tx, [...new Set(counted.map(({ ownerId }) => ownerId))])
          : new Map<string, string | null>();
      const groups = new Map<string | null, { name: string; bids: BidFact[] }>();
      for (const bid of counted) {
        const group =
          by === 'funder'
            ? bid.funder
            : by === 'reason'
              ? bid.reason
              : { id: bid.ownerId, name: names.get(bid.ownerId) ?? '' };
        const held = groups.get(group?.id ?? null) ?? { name: group?.name ?? '', bids: [] };
        held.bids.push(bid);
        groups.set(group?.id ?? null, held);
      }
      const heard = counted.flatMap(({ sentOn, decidedOn, state }) =>
        decidedOn !== null && state !== 'dropped' && inside(decidedOn)
          ? [daysBetween(sentOn, decidedOn)]
          : [],
      );
      return {
        currency,
        from,
        to,
        years: Array.from({ length: thisYear - first + 1 }, (_, index) => {
          const year = first + index;
          return {
            year,
            name: yearName(year, yearStart),
            ...tally(bids, (day) => yearOf(day, yearStart) === year),
          };
        }),
        total: tally(counted, inside),
        daysToHear: median(heard),
        by,
        rows: [...groups]
          .map(([id, { name, bids: own }]) => ({ id, name, ...tally(own, inside) }))
          .sort(
            (a, b) => b.wonMinor - a.wonMinor || b.sent - a.sent || a.name.localeCompare(b.name),
          ),
        missingRates: missingRates(),
      };
    },
  };
}
