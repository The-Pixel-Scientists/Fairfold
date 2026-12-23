// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The module's entry in the platform's approvals list (ADR 0038): a vacancy
// someone asked to recruit for. Any member who may approve one reaches every
// vacancy, so reach only finds the row. A vacancy is about no one, so its
// approval names no party.

import { vacancyWorkflow } from '../contracts/index.ts';
import { peopleDb, type Tx } from './context.ts';

interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

export const peopleApprovalKinds = [
  {
    definition: vacancyWorkflow,
    // The vacancy's own page shows why the post is needed, so it is decided there.
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await peopleDb(tx)
          .selectFrom('people.vacancy')
          .select(['approval_request_id', 'id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(
          rows.flatMap((row) =>
            row.approval_request_id === null ? [] : [[row.approval_request_id, row.id] as const],
          ),
        );
      },
      partyId: () => Promise.resolve(null),
    },
  },
] as const;
