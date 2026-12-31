// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The released awards the 360Giving file is built from: accepted decisions
// that have been released, with the round and programme each belongs to, and
// nothing else (architecture rule 8). Callers add their own scope and limit.

import type { Tx } from '../programme/tables.ts';
import { exportDb } from './tables.ts';

/**
 * `standingOn` is the funder's today, and leaves out an award whose offer was
 * taken back by then, as the public funding page does
 * (engage.public_funding()): no grant was made. Only a reader whose role may
 * read a grant's status can ask for it.
 */
export function releasedAwards(tx: Tx, { standingOn }: { standingOn?: string } = {}) {
  const awards = exportDb(tx)
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select([
      'a.id as application_id',
      'a.organisation_id',
      'd.amount_minor',
      'd.currency',
      'd.released_at',
      'd.updated_at as decision_updated_at',
      'r.title as round_title',
      'r.updated_at as round_updated_at',
      'p.title as programme_title',
      'p.summary as programme_summary',
      'p.updated_at as programme_updated_at',
    ])
    .where('d.outcome', '=', 'accepted')
    .where('d.released_at', 'is not', null)
    .orderBy('d.released_at')
    .orderBy('d.id');
  if (standingOn === undefined) return awards;
  return awards.where((eb) =>
    eb(
      eb
        .selectFrom('grants.grant_status as s')
        .select('s.status')
        .whereRef('s.application_id', '=', 'a.id')
        .where('s.effective_on', '<=', eb.cast<Date>(eb.val(standingOn), 'date'))
        .orderBy('s.effective_on', 'desc')
        .orderBy('s.created_at', 'desc')
        .orderBy('s.id', 'desc')
        .limit(1),
      'is distinct from',
      'offer_withdrawn',
    ),
  );
}

/** What an award was changed to, and when, by the last variation applied to it. */
export interface VariedAward {
  readonly amountMinor: string;
  readonly at: Date | null;
}

const IDS_AT_ONCE = 1000;

/**
 * The awards among these that a variation has changed, by application, as the
 * grants register reads them (currentAward()): the last variation applied
 * gives the award. An award nobody varied is not in the answer.
 */
export async function variedAwards(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, VariedAward>> {
  const varied = new Map<string, VariedAward>();
  for (let from = 0; from < applicationIds.length; from += IDS_AT_ONCE) {
    const rows = await exportDb(tx)
      .selectFrom('grants.variation')
      .select(['application_id', 'award_after_minor', 'settled_at'])
      .where('application_id', 'in', applicationIds.slice(from, from + IDS_AT_ONCE))
      .where('status', '=', 'applied')
      .orderBy('settled_at')
      .orderBy('id')
      .execute();
    for (const row of rows) {
      varied.set(row.application_id, { amountMinor: row.award_after_minor, at: row.settled_at });
    }
  }
  return varied;
}

/** The awards as they stand now: a varied one with the amount it was changed to, and when. */
export function withVariations<Row extends { application_id: string; amount_minor: string | null }>(
  rows: readonly Row[],
  varied: ReadonlyMap<string, VariedAward>,
): (Row & { varied_at: Date | null })[] {
  return rows.map((row) => {
    const change = varied.get(row.application_id);
    return change === undefined
      ? { ...row, varied_at: null }
      : { ...row, amount_minor: change.amountMinor, varied_at: change.at };
  });
}
