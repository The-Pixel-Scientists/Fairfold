// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Somebody can both review and run a round. Until they have submitted their
// own review of an application, what the others gave it is kept from them on
// every page that would show it, so their score is their own (ADR 0129).

import type { Withheld } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { assessmentDb } from './tables.ts';

export interface WithheldScores {
  /** Why the application's scores at the stage are kept from the member, or undefined when they are not. */
  at(applicationId: string, stageId: string): Withheld | undefined;
  /** The same for its scores across every stage. */
  any(applicationId: string): Withheld | undefined;
}

/** The applications whose scores are kept from a member. */
export async function withheldFrom(tx: Tx, membershipId: string): Promise<WithheldScores> {
  const rows = await assessmentDb(tx)
    .selectFrom('grants.assignment')
    .select(['application_id', 'stage_id'])
    .where('reviewer_membership_id', '=', membershipId)
    .where('status', '=', 'assigned')
    .execute();
  const open = new Set<string>();
  for (const row of rows) {
    open.add(row.application_id).add(`${row.application_id}:${row.stage_id}`);
  }
  const because = (key: string): Withheld | undefined => (open.has(key) ? 'own_review' : undefined);
  return {
    at: (applicationId, stageId) => because(`${applicationId}:${stageId}`),
    any: (applicationId) => because(applicationId),
  };
}
