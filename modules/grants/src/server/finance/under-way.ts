// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applications under way in each open round (contracts/finance/under-way.ts).
// The database counts them, so no application's answers, applicant or
// organisation is ever read here.

import { ENOUGH_UNSENT, LATELY_DAYS } from '../../contracts/index.ts';
import type { ApplicationsUnderWay } from '../../contracts/index.ts';
import { openRounds } from '../applications/rounds.ts';
import { applicationsDb } from '../applications/tables.ts';
import type { Args } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';

type CountTables = {
  'grants.application': {
    round_id: string;
    submitted_at: Date | null;
    created_at: Date;
    updated_at: Date;
  };
};

const countDb = (tx: Tx) => tx.$extendTables<CountTables>();

export async function getApplicationsUnderWay({
  tx,
}: Args<unknown>): Promise<ApplicationsUnderWay> {
  const rounds = await openRounds(applicationsDb(tx))
    .select([
      'r.id',
      'r.title',
      'r.closes_at',
      'r.timezone',
      'p.id as programme_id',
      'p.title as programme_title',
    ])
    .orderBy('r.closes_at')
    .orderBy('r.id')
    .execute();
  if (rounds.length === 0) return { rounds: [] };
  const since = new Date(Date.now() - LATELY_DAYS * 24 * 60 * 60 * 1000);
  const counted = await countDb(tx)
    .selectFrom('grants.application')
    .select((eb) => {
      const count = eb.fn.countAll<string>();
      return [
        'round_id',
        count.filterWhere('submitted_at', 'is', null).as('unsent'),
        count
          .filterWhere('submitted_at', 'is', null)
          .filterWhere('created_at', '>=', since)
          .as('started_lately'),
        count
          .filterWhere('submitted_at', 'is', null)
          .filterWhere('updated_at', '>=', since)
          .as('changed_lately'),
        count.filterWhere('submitted_at', 'is not', null).as('sent'),
        count.filterWhere('submitted_at', '>=', since).as('sent_lately'),
      ];
    })
    .where(
      'round_id',
      'in',
      rounds.map((round) => round.id),
    )
    .groupBy('round_id')
    .execute();
  const countOf = new Map(counted.map((row) => [row.round_id, row]));
  return {
    rounds: rounds.map((round) => {
      const count = countOf.get(round.id);
      const unsent = Number(count?.unsent ?? 0);
      const lately = (counted: string | undefined) =>
        unsent > 0 && unsent < ENOUGH_UNSENT ? null : Number(counted ?? 0);
      return {
        id: round.id,
        title: round.title,
        programme: { id: round.programme_id, title: round.programme_title },
        closesAt: round.closes_at.toISOString(),
        timezone: round.timezone,
        unsent,
        startedLately: lately(count?.started_lately),
        changedLately: lately(count?.changed_lately),
        sent: Number(count?.sent ?? 0),
        sentLately: Number(count?.sent_lately ?? 0),
      };
    }),
  };
}
