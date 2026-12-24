// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an application stands, and taking back one that is still open: by
// whoever applied, or because the membership it was about has ended.

import type { ApplicationStatus } from '../contracts/index.ts';
import { applicationReads, OPEN, type ApplicationRow } from './application-rows.ts';
import {
  helpers,
  membershipDb,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';

export function withdrawing(deps: MembershipDependencies) {
  const { now } = helpers(deps);
  const { applicationRows } = applicationReads(deps);

  async function setStatus(
    tx: Tx,
    context: MembershipContext,
    row: ApplicationRow,
    status: ApplicationStatus,
    more: { readonly approval_request_id?: string; readonly decision_words?: string } = {},
  ): Promise<void> {
    const decided = !OPEN.includes(status);
    await membershipDb(tx)
      .updateTable('membership.application')
      .set({
        ...more,
        status,
        decided_at: decided ? now() : null,
        decided_by: status === 'accepted' || status === 'refused' ? context.membership.id : null,
        updated_by: context.membership.id,
      })
      .where('id', '=', row.id)
      .execute();
    const actions = {
      waiting: 'membership.application.taken_back',
      asked: 'membership.application.asked',
      accepted: 'membership.application.accepted',
      refused: 'membership.application.refused',
      withdrawn: 'membership.application.withdrawn',
    } as const;
    await context.audit.record({
      action: actions[status],
      entityId: row.id,
      changes: { 'membership.application.status': { before: row.status, after: status } },
    });
  }

  /**
   * Withdraws a member's open application, and says whether there was one.
   * Only whoever asked for an approval can take the request back, so anyone
   * else leaves it, and nobody is shown the request of a withdrawn
   * application (approvals.ts). The member is held first.
   */
  async function withdrawOpen(
    tx: Tx,
    context: MembershipContext,
    memberId: string,
  ): Promise<boolean> {
    const row = await applicationRows(tx)
      .where('a.member_id', '=', memberId)
      .where('a.status', 'in', [...OPEN])
      .forUpdate('a')
      .executeTakeFirst();
    if (row === undefined) return false;
    if (row.approval_request_id !== null && row.status === 'asked') {
      const request = await membershipDb(tx)
        .selectFrom('app.approval_request')
        .select('requested_by')
        .where('id', '=', row.approval_request_id)
        .executeTakeFirst();
      if (request?.requested_by === context.membership.id) {
        await context.workflow.withdraw(row.approval_request_id, 'changes_needed');
      }
    }
    await setStatus(tx, context, row, 'withdrawn');
    return true;
  }

  return { setStatus, withdrawOpen };
}
