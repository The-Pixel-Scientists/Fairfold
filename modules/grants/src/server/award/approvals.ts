// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants' side of the approval engine (ADR 0038): a variation of an award
// and a programme's case (#208), and the way from a request to the variation it
// is about, through the variation's own link to it. Grants' staff routes
// cover the whole organisation, so a member reaches every linked request.

import { programmeCaseWorkflow, variationWorkflow } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { awardDb } from './tables.ts';

/** The caller, from the session, as the platform names it. */
interface Reader {
  readonly userId: string;
  readonly membershipId: string;
}

export const grantsApprovalKinds = [
  {
    definition: variationWorkflow,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await awardDb(tx)
          .selectFrom('grants.variation')
          .select(['approval_request_id', 'id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.id]));
      },
    },
  },
  {
    definition: programmeCaseWorkflow,
    subjects: {
      // A case is reached through its programme, which the console opens.
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await tx
          .$extendTables<{
            'grants.programme_case': { approval_request_id: string; programme_id: string };
          }>()
          .selectFrom('grants.programme_case')
          .select(['approval_request_id', 'programme_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.programme_id]));
      },
    },
  },
] as const;
