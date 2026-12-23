// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the approval engine needs to reach an expense claim (ADR 0038): the
// claim is its own link table, and row-level security with the approver's
// permission is its scope. The tool moves the claim as it is decided, so its
// own route decides.

import { expenseClaimWorkflow } from '../contracts/index.ts';
import { volunteersDb, type Tx } from './context.ts';

interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

export const volunteersApprovalKinds = [
  {
    definition: expenseClaimWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await volunteersDb(tx)
          .selectFrom('volunteers.expense_claim')
          .select(['approval_request_id', 'id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(
          rows.flatMap((row) =>
            row.approval_request_id === null ? [] : [[row.approval_request_id, row.id] as const],
          ),
        );
      },
      async partyId(tx: Tx, subjectId: string) {
        const row = await volunteersDb(tx)
          .selectFrom('volunteers.expense_claim as c')
          .innerJoin('volunteers.volunteer as v', 'v.id', 'c.volunteer_id')
          .select('v.person_id')
          .where('c.id', '=', subjectId)
          .executeTakeFirst();
        return row?.person_id ?? null;
      },
    },
  },
] as const;
