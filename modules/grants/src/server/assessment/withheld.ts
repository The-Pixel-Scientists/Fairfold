// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Somebody can both review and run a round. Until they have submitted their
// own review of an application, what the others gave it is kept from them on
// every page that would show it, so their score is their own (ADR 0129).

import type { Tx } from '../programme/tables.ts';
import { assessmentDb } from './tables.ts';

export interface OpenReviews {
  /** Whether the member has an open review of the application at the stage. */
  at(applicationId: string, stageId: string): boolean;
  /** Whether they have one at any stage. */
  any(applicationId: string): boolean;
}

/** The applications a member has still to submit a review of. A declared conflict is no open review. */
export async function openReviewsOf(tx: Tx, membershipId: string): Promise<OpenReviews> {
  const rows = await assessmentDb(tx)
    .selectFrom('grants.assignment')
    .select(['application_id', 'stage_id'])
    .where('reviewer_membership_id', '=', membershipId)
    .where('status', '=', 'assigned')
    .execute();
  const pairs = new Set(rows.map((row) => `${row.application_id}:${row.stage_id}`));
  const applications = new Set(rows.map((row) => row.application_id));
  return {
    at: (applicationId, stageId) => pairs.has(`${applicationId}:${stageId}`),
    any: (applicationId) => applications.has(applicationId),
  };
}
