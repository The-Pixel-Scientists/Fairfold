// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's workflow for the platform's list of approval kinds
// (ADR 0038). A request's subject is its budget move, reached through the
// move's own link. Fund Accounting covers the whole organisation, so a
// member reaches every move.

import { budgetMoveWorkflow } from '../contracts/index.ts';
import { fundsDb, type Tx } from './context.ts';

/** The caller, from the session, as the platform names it. */
interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

export const fundsApprovalKinds = [
  {
    definition: budgetMoveWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await fundsDb(tx)
          .selectFrom('funds.budget_move')
          .select(['approval_request_id', 'id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.id]));
      },
    },
  },
] as const;
