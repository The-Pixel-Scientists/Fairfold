// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The module's entry in the platform's approvals list (ADR 0038): an
// application a colleague asked someone to approve. Any member who may
// decide one reaches every application, so reach only finds the row. It is
// about whoever applied, so its approval names them.

import { applicationWorkflow } from '../contracts/index.ts';
import { membershipDb, type Tx } from './context.ts';

interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

export const membershipApprovalKinds = [
  {
    definition: applicationWorkflow,
    // The application's own page shows the answers and what the grade asks, so it is decided there.
    decidedInTool: true,
    subjects: {
      // Someone who took their application back, or left, cannot take back the
      // request a member of staff made about it, so nobody is asked to decide it.
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await membershipDb(tx)
          .selectFrom('membership.application')
          .select(['approval_request_id', 'id'])
          .where('approval_request_id', 'in', [...requestIds])
          .where('status', '!=', 'withdrawn')
          .execute();
        return new Map(
          rows.flatMap((row) =>
            row.approval_request_id === null ? [] : [[row.approval_request_id, row.id] as const],
          ),
        );
      },
      async partyId(tx: Tx, applicationId: string) {
        const row = await membershipDb(tx)
          .selectFrom('membership.application as a')
          .innerJoin('membership.member as m', 'm.id', 'a.member_id')
          .select(['m.person_id', 'm.organisation_id'])
          .where('a.id', '=', applicationId)
          .executeTakeFirst();
        return row?.person_id ?? row?.organisation_id ?? null;
      },
    },
  },
] as const;
