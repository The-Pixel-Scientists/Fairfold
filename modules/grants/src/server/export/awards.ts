// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The released awards the 360Giving file is built from: accepted decisions
// that have been released, with the round and programme each belongs to, and
// nothing else (architecture rule 8). Callers add their own scope and limit.

import type { Tx } from '../programme/tables.ts';
import { exportDb } from './tables.ts';

export function releasedAwards(tx: Tx) {
  return exportDb(tx)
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
}
