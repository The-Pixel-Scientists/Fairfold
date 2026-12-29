// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Somebody can both review and run a round. Until they have submitted their
// own review of an application, what the others gave it is kept from them on
// every page and report that would show it, so their score is their own. Where
// they have declared a conflict of interest on it, it stays kept from them
// (ADR 0129).

import type { Withheld } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { assessmentDb } from './tables.ts';

export interface WithheldScores {
  /** Why the application's scores at the stage are kept from the member, or undefined when they are not. */
  at(applicationId: string, stageId: string): Withheld | undefined;
  /** The same for its scores across every stage. */
  any(applicationId: string): Withheld | undefined;
}

/** The applications whose scores are kept from a member. A conflict is with the application, so it covers every stage. */
export async function withheldFrom(tx: Tx, membershipId: string): Promise<WithheldScores> {
  const rows = await assessmentDb(tx)
    .selectFrom('grants.assignment')
    .select(['application_id', 'stage_id', 'status'])
    .where('reviewer_membership_id', '=', membershipId)
    .where('status', 'in', ['assigned', 'conflicted'])
    .execute();
  const conflicts = new Set<string>();
  const open = new Set<string>();
  for (const row of rows) {
    if (row.status === 'conflicted') conflicts.add(row.application_id);
    else open.add(row.application_id).add(`${row.application_id}:${row.stage_id}`);
  }
  const because = (applicationId: string, key: string): Withheld | undefined =>
    conflicts.has(applicationId) ? 'conflict' : open.has(key) ? 'own_review' : undefined;
  return {
    at: (applicationId, stageId) => because(applicationId, `${applicationId}:${stageId}`),
    any: (applicationId) => because(applicationId, applicationId),
  };
}

/** The rows of scores a member may read: those not kept from them at their application's stage. */
export async function scoresOpenTo<Row extends Readonly<Record<string, unknown>>>(
  tx: Tx,
  membershipId: string,
  rows: readonly Row[],
): Promise<Row[]> {
  const kept = await withheldFrom(tx, membershipId);
  return rows.filter(
    (row) => kept.at(String(row['application_id']), String(row['stage_id'])) === undefined,
  );
}
