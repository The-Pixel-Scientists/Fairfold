// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants' side of the approval engine (ADR 0038): the workflows it ships, a
// variation of an award, a programme's case (#208) and a move along a
// round's flow that needs sign-off, and the way from a request to the record
// it is about, through each one's own link to it (a stage move reaches its
// application, a case its programme). Grants' staff routes cover the whole
// organisation, so a member reaches every linked request.

import {
  programmeCaseWorkflow,
  stageMoveWorkflow,
  variationWorkflow,
} from '../../contracts/index.ts';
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
    decidedInTool: true,
    subjects: {
      // A variation is reached through its grant's application, which the console opens.
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await awardDb(tx)
          .selectFrom('grants.variation')
          .select(['approval_request_id', 'application_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.application_id]));
      },
    },
  },
  {
    definition: programmeCaseWorkflow,
    decidedInTool: true,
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
  {
    definition: stageMoveWorkflow,
    decidedInTool: true,
    subjects: {
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await tx
          .$extendTables<{
            'grants.stage_move': { approval_request_id: string; application_id: string };
          }>()
          .selectFrom('grants.stage_move')
          .select(['approval_request_id', 'application_id'])
          .where('approval_request_id', 'in', [...requestIds])
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.application_id]));
      },
    },
  },
] as const;
