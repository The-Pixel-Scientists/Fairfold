// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one way into a candidate's own side: their application, found through
// their own person. Somebody else's, and one whose record has been deleted,
// both read as not there.

import type { PeopleContext, PeopleDependencies, Tx } from './context.ts';
import { candidateRows, type CandidateRow } from './moves.ts';

export const ownCandidate =
  (deps: PeopleDependencies) =>
  async (tx: Tx, context: PeopleContext, candidateId: string): Promise<CandidateRow> => {
    const personId = await deps.personFor(tx, context.session.userId);
    if (personId === null) throw deps.notFound();
    const row = await candidateRows(tx)
      .where('c.id', '=', candidateId)
      .where('c.person_id', '=', personId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  };
