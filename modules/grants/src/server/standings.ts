// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each organisation is to the funder, for crm (ADR 0016): it has a live
// grant, was awarded one with none live, or applied and was never awarded
// one. An organisation left out never applied. Live is what the register
// calls live. A decision counts only once it is released (rule 8), and a
// draft not at all, so neither shows through here. Nothing while grants is
// switched off.

import { withdrawnOffers } from './award/status.ts';
import type { Tx } from './programme/tables.ts';
import { ratingDb } from './ratings/tables.ts';
import { grantsIsOn } from './timeline-reads.ts';

export async function organisationStandings(
  tx: Tx,
): Promise<ReadonlyMap<string, 'live' | 'funded' | 'applied'> | null> {
  if (!(await grantsIsOn(tx))) return null;
  const rows = await ratingDb(tx)
    .$extendTables<{
      'grants.application': {
        id: string;
        organisation_id: string | null;
        status: string;
        submitted_at: Date | null;
      };
    }>()
    .selectFrom('grants.application as a')
    .leftJoin('grants.decision as d', 'd.application_id', 'a.id')
    .leftJoin('grants.agreement as g', 'g.application_id', 'a.id')
    .leftJoin('grants.closeout as c', 'c.application_id', 'a.id')
    .select([
      'a.id as application_id',
      'a.organisation_id',
      'd.outcome',
      'd.released_at',
      'd.amount_minor',
    ])
    .select(['g.state', 'c.closed_at'])
    .where('a.organisation_id', 'is not', null)
    .where('a.status', '<>', 'draft')
    .where('a.submitted_at', 'is not', null)
    .execute();
  const takenBack = await withdrawnOffers(tx);
  const standings = new Map<string, 'live' | 'funded' | 'applied'>();
  for (const row of rows) {
    const id = row.organisation_id;
    if (id === null) continue;
    const awarded =
      row.outcome === 'accepted' && row.released_at !== null && row.amount_minor !== null;
    const live =
      awarded &&
      !takenBack.has(row.application_id) &&
      row.closed_at === null &&
      (row.state === null || row.state === 'accepted');
    if (live) standings.set(id, 'live');
    else if (awarded && standings.get(id) !== 'live') standings.set(id, 'funded');
    else if (!standings.has(id)) standings.set(id, 'applied');
  }
  return standings;
}
