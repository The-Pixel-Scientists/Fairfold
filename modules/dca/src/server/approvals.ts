// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The purchase approval for the platform's list of approval kinds (ADR
// 0038). A request's subject is its purchase, where the quote is approved.
// Activities covers the whole organisation, so a member reaches every one.

import { purchaseWorkflow } from '../contracts/index.ts';
import { dcaDb, type Tx } from './context.ts';

/** The caller, from the session, as the platform names it. */
interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

export const dcaApprovalKinds = [
  {
    definition: purchaseWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await dcaDb(tx)
          .selectFrom('dca.purchase_approval')
          .select(['approval_request_id', 'purchase_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.purchase_id]));
      },
    },
  },
] as const;
