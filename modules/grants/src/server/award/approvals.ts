// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants' side of the approval engine (ADR 0038): the workflows it ships, a
// variation of an award, a programme's case (#208), a move along a round's
// flow that needs sign-off and an award under the delegated authority (#334), and the way from a request to the record
// it is about, through each one's own link to it (a stage move reaches its
// application, a case its programme). Grants' staff routes cover the whole
// organisation, so a member reaches every linked request.

import {
  awardWorkflow,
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
      // A move still waiting on an application its applicant has withdrawn
      // can never be made, so nobody is asked for it (#441). Its request
      // stays open behind that: only whoever asked may withdraw a request.
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await tx
          .$extendTables<{
            'grants.stage_move': {
              approval_request_id: string;
              application_id: string;
              status: string;
            };
            'grants.application': { id: string; status: string };
          }>()
          .selectFrom('grants.stage_move as m')
          .innerJoin('grants.application as a', 'a.id', 'm.application_id')
          .select(['m.approval_request_id', 'm.application_id'])
          .where('m.approval_request_id', 'in', [...requestIds])
          .where((eb) =>
            eb.or([eb('m.status', '<>', 'requested'), eb('a.status', '<>', 'withdrawn')]),
          )
          .execute();
        return new Map(rows.map((row) => [row.approval_request_id, row.application_id]));
      },
    },
  },
  {
    // Decided in the approvals inbox: approving is all there is, and the
    // release that follows is its own person's action.
    definition: awardWorkflow,
    subjects: {
      // An award still waiting when its applicant withdraws can never be
      // released, so nobody is asked for it, as for a stage move above. Nor
      // once a board's decision is named on it: the board has decided it.
      async reach(tx: Tx, _reader: Reader, requestIds: readonly string[]) {
        if (requestIds.length === 0) return new Map<string, string>();
        const rows = await tx
          .$extendTables<{
            'grants.decision': {
              approval_request_id: string | null;
              application_id: string;
              board_decision_id: string | null;
            };
            'grants.application': { id: string; status: string };
            'app.approval_request': { id: string; status: string };
          }>()
          .selectFrom('grants.decision as d')
          .innerJoin('grants.application as a', 'a.id', 'd.application_id')
          .innerJoin('app.approval_request as r', 'r.id', 'd.approval_request_id')
          .select(['d.approval_request_id', 'd.application_id'])
          .where('d.approval_request_id', 'in', [...requestIds])
          .where((eb) =>
            eb.or([
              eb('r.status', '<>', 'pending'),
              eb.and([eb('a.status', '<>', 'withdrawn'), eb('d.board_decision_id', 'is', null)]),
            ]),
          )
          .execute();
        return new Map(
          rows.flatMap((row) =>
            row.approval_request_id === null
              ? []
              : [[row.approval_request_id, row.application_id] as const],
          ),
        );
      },
    },
  },
] as const;
