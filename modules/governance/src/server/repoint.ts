// SPDX-License-Identifier: AGPL-3.0-or-later
//
// governance's part of a party merge (ADR 0025), run in the merge's own
// transaction whether or not governance is switched on for the tenant. The
// seats, declared interests, votes, attendance, confirmations, access to the
// trustees' pages, and answers to and comments on proposals that name the
// loser now name the survivor, and nothing else about them changes. In an
// organisation merge, the interests declared in the loser and the decisions
// and proposals about it now name the survivor (migrations 0219 and 0471). An erased person's
// interest stays put: it changes no more.
//
// Where the survivor already holds what the loser's row would give them, an
// open seat on the same board, a vote on the same decision, an answer to the
// same proposal, attendance at the same meeting or access of their own, the loser's row stays where it is: both were recorded,
// and choosing between them is not the merge's to do. The tenant is the
// transaction's.

import { moveRows } from '@pixel-scientists/db';
import {
  givesBack,
  type RepointInput,
  type RepointParty,
  type RepointResult,
  type RepointRow,
} from '@pixel-scientists/party/contracts';

import { governanceDb, type Tx } from './context.ts';

const repointed = (table: string, ids: readonly { id: string }[]): RepointRow[] =>
  ids.map(({ id }) => ({ table, rowId: id, change: 'repointed' }));

async function repoint(
  tx: Tx,
  { loserId, survivorId, kind }: RepointInput,
): Promise<RepointResult> {
  const db = governanceDb(tx);
  if (kind === 'organisation') {
    const declared = await db
      .updateTable('governance.declared_interest')
      .set({ organisation_id: survivorId })
      .where('organisation_id', '=', loserId)
      .where((eb) =>
        eb.not(eb.fn<boolean>('party.is_erased', [eb.ref('tenant_id'), eb.ref('person_id')])),
      )
      .returning('id')
      .execute();
    const subjects = await db
      .updateTable('governance.decision_subject')
      .set({ organisation_id: survivorId })
      .where('organisation_id', '=', loserId)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('governance.decision_subject as kept')
              .select('kept.id')
              .whereRef('kept.decision_id', '=', 'governance.decision_subject.decision_id')
              .where('kept.organisation_id', '=', survivorId),
          ),
        ),
      )
      .returning('id')
      .execute();
    const proposed = await db
      .updateTable('governance.proposal_subject')
      .set({ organisation_id: survivorId })
      .where('organisation_id', '=', loserId)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('governance.proposal_subject as kept')
              .select('kept.id')
              .whereRef('kept.proposal_id', '=', 'governance.proposal_subject.proposal_id')
              .where('kept.organisation_id', '=', survivorId),
          ),
        ),
      )
      .returning('id')
      .execute();
    return {
      ok: true,
      rows: [
        ...repointed('governance.declared_interest', declared),
        ...repointed('governance.decision_subject', subjects),
        ...repointed('governance.proposal_subject', proposed),
      ],
    };
  }
  const seats = await db
    .updateTable('governance.board_member')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.or([
        eb('ended_on', 'is not', null),
        eb.not(
          eb.exists(
            eb
              .selectFrom('governance.board_member as kept')
              .select('kept.id')
              .whereRef('kept.board_id', '=', 'governance.board_member.board_id')
              .where('kept.person_id', '=', survivorId)
              .where('kept.ended_on', 'is', null),
          ),
        ),
      ]),
    )
    .returning('id')
    .execute();
  const interests = await db
    .updateTable('governance.declared_interest')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const votes = await db
    .updateTable('governance.vote')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('governance.vote as kept')
            .select('kept.id')
            .whereRef('kept.decision_id', '=', 'governance.vote.decision_id')
            .where('kept.person_id', '=', survivorId),
        ),
      ),
    )
    .returning('id')
    .execute();
  const attended = await db
    .updateTable('governance.meeting_attendance')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('governance.meeting_attendance as kept')
            .select('kept.id')
            .whereRef('kept.meeting_id', '=', 'governance.meeting_attendance.meeting_id')
            .where('kept.person_id', '=', survivorId),
        ),
      ),
    )
    .returning('id')
    .execute();
  const answered = await db
    .updateTable('governance.proposal_answer')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('governance.proposal_answer as kept')
            .select('kept.id')
            .whereRef('kept.proposal_id', '=', 'governance.proposal_answer.proposal_id')
            .where('kept.person_id', '=', survivorId),
        ),
      ),
    )
    .returning('id')
    .execute();
  const said = await db
    .updateTable('governance.proposal_comment')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const asked = await db
    .updateTable('governance.meeting_comment')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const confirmed = await db
    .updateTable('governance.interest_confirmation')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .returning('id')
    .execute();
  const access = await db
    .updateTable('governance.trustee_access')
    .set({ person_id: survivorId })
    .where('person_id', '=', loserId)
    .where((eb) =>
      eb.or([
        eb('status', '=', 'ended'),
        eb.not(
          eb.exists(
            eb
              .selectFrom('governance.trustee_access as kept')
              .select('kept.id')
              .where('kept.person_id', '=', survivorId)
              .where('kept.status', '<>', 'ended'),
          ),
        ),
      ]),
    )
    .returning('id')
    .execute();
  return {
    ok: true,
    rows: [
      ...repointed('governance.board_member', seats),
      ...repointed('governance.declared_interest', interests),
      ...repointed('governance.vote', votes),
      ...repointed('governance.meeting_attendance', attended),
      ...repointed('governance.interest_confirmation', confirmed),
      ...repointed('governance.trustee_access', access),
      ...repointed('governance.proposal_answer', answered),
      ...repointed('governance.proposal_comment', said),
      ...repointed('governance.meeting_comment', asked),
    ],
  };
}

/** governance's entry in the registry the merge executor runs. */
export const governanceRepoint: RepointParty<Tx> = {
  module: 'governance',
  repoint,
  restore: givesBack(moveRows, {
    person: {
      'governance.board_member': 'person_id',
      'governance.declared_interest': 'person_id',
      'governance.vote': 'person_id',
      'governance.meeting_attendance': 'person_id',
      'governance.interest_confirmation': 'person_id',
      'governance.trustee_access': 'person_id',
      'governance.proposal_answer': 'person_id',
      'governance.proposal_comment': 'person_id',
      'governance.meeting_comment': 'person_id',
    },
    organisation: {
      'governance.declared_interest': 'organisation_id',
      'governance.decision_subject': 'organisation_id',
      'governance.proposal_subject': 'organisation_id',
    },
  }),
};
