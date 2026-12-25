// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who wrote on a meeting's papers or on a proposal, and so whom to tell when
// somebody else does (ADR 0091).

import {
  governanceDb,
  type CommentedRecord,
  type GovernanceDependencies,
  type PersonalContext,
  type Tx,
} from './context.ts';

/** Who wrote each comment and when, oldest first. A comment from staff has no person. */
export async function writersOf(tx: Tx, { about, recordId }: CommentedRecord) {
  const db = governanceDb(tx);
  return about === 'meeting'
    ? db
        .selectFrom('governance.meeting_comment')
        .select(['person_id', 'created_at'])
        .where('meeting_id', '=', recordId)
        .orderBy('created_at')
        .orderBy('id')
        .execute()
    : db
        .selectFrom('governance.proposal_comment')
        .select(['person_id', 'created_at'])
        .where('proposal_id', '=', recordId)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
}

/** Queues an email to each of the staff who run meetings, about something a trustee wrote. */
export const tellStaff = async (
  deps: GovernanceDependencies,
  tx: Tx,
  context: PersonalContext,
  record: CommentedRecord,
) =>
  deps.emailAboutComment(
    tx,
    context,
    record,
    (await deps.membersWith(tx, 'governance.meetings.manage')).map((id) => ({ to: 'staff', id })),
  );

/** Queues an email to each trustee who wrote there, about something staff wrote. */
export const tellWhoAsked = async (
  deps: GovernanceDependencies,
  tx: Tx,
  context: PersonalContext,
  record: CommentedRecord,
) => {
  const asked = new Set(
    (await writersOf(tx, record)).flatMap(({ person_id: id }) => (id === null ? [] : [id])),
  );
  await deps.emailAboutComment(
    tx,
    context,
    record,
    [...asked].map((id) => ({ to: 'trustee', id })),
  );
};
