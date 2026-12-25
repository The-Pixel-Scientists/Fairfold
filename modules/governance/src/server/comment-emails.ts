// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The emails about comments on a meeting's papers or on a proposal (ADR
// 0091): a trustee's question reaches the staff who run the meetings, and
// an answer from staff reaches whoever asked. Neither says what was written
// or who wrote it, since an inbox may be shared. The job waits a little, so
// that several comments in a row make one email, and everything is read
// again as it is sent, so nobody is told of a question already answered.

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { formatDay } from '@pixel-scientists/domain/platform';

import { writersOf } from './comment-readers.ts';
import { takesComments } from './comments.ts';
import { governanceDb, type CommentedRecord, type CommentReader, type Tx } from './context.ts';
import type { ProposalEmailDependencies } from './proposal-emails.ts';

/** The group and what the comments are about, or null where it takes no more of them. */
async function openRecord(tx: Tx, { about, recordId }: CommentedRecord) {
  const db = governanceDb(tx);
  if (about === 'proposal') {
    const row = await db
      .selectFrom('governance.proposal as p')
      .innerJoin('governance.board as b', 'b.id', 'p.board_id')
      .select(['p.board_id', 'p.status', 'b.name', 'b.archived_at'])
      .where('p.id', '=', recordId)
      .executeTakeFirst();
    if (row === undefined) return undefined;
    if (row.status !== 'open' || row.archived_at !== null) return null;
    return { boardId: row.board_id, board: row.name, heldOn: null };
  }
  const row = await db
    .selectFrom('governance.meeting as m')
    .innerJoin('governance.board as b', 'b.id', 'm.board_id')
    .select((eb) => [
      'm.board_id',
      'm.status',
      'm.minutes_approved_at',
      eb.cast<string>('m.held_on', 'text').as('held_on'),
      'b.name',
      'b.archived_at',
    ])
    .where('m.id', '=', recordId)
    .executeTakeFirst();
  if (row === undefined) return undefined;
  if (!takesComments(row.status, row.minutes_approved_at) || row.archived_at !== null) return null;
  return { boardId: row.board_id, board: row.name, heldOn: row.held_on };
}

/** Whether they still sit on the group and may still open its pages. */
async function stillReads(tx: Tx, boardId: string, personId: string): Promise<boolean> {
  const db = governanceDb(tx);
  const today = await funderToday(tx);
  const [seat, access] = await Promise.all([
    db
      .selectFrom('governance.board_member')
      .select('id')
      .where('board_id', '=', boardId)
      .where('person_id', '=', personId)
      .where((eb) => eb.or([eb('started_on', 'is', null), eb('started_on', '<=', today)]))
      .where((eb) => eb.or([eb('ended_on', 'is', null), eb('ended_on', '>', today)]))
      .executeTakeFirst(),
    db
      .selectFrom('governance.trustee_access')
      .select('id')
      .where('person_id', '=', personId)
      .where('status', '=', 'active')
      .executeTakeFirst(),
  ]);
  return seat !== undefined && access !== undefined;
}

export interface CommentEmailDependencies extends ProposalEmailDependencies {
  /** Emails a member of staff, if they may still run meetings. */
  readonly sendToStaff: (
    tx: Tx,
    membershipId: string,
    email: { readonly subject: string; readonly text: string },
  ) => Promise<void>;
  /** A console page's address, or null where the console's is not set. */
  readonly consoleLink: (tx: Tx, path: `/${string}`) => Promise<string | null>;
}

export async function sendCommentEmail(
  tx: Tx,
  deps: CommentEmailDependencies,
  asked: CommentedRecord & CommentReader,
  requestId: string,
): Promise<'missing' | 'done'> {
  const record = await openRecord(tx, asked);
  if (record === undefined) return 'missing';
  if (record === null) return 'done';
  const writers = await writersOf(tx, asked);
  const last = (from: (personId: string | null) => boolean) =>
    writers.findLastIndex(({ person_id: id }) => from(id));
  const answered = last((id) => id === null);
  const { about, recordId } = asked;
  const { board, boardId, heldOn } = record;
  const what =
    heldOn === null
      ? `what ${board} is being asked to decide`
      : `the papers for the ${board} meeting on ${formatDay(heldOn, undefined, await funderFormats(tx))}`;
  const unsaid = 'To keep it private, this email does not say what was written.';

  if (asked.to === 'staff') {
    // A colleague has answered since.
    if (answered > last((id) => id !== null)) return 'done';
    const link = await deps.consoleLink(
      tx,
      about === 'meeting'
        ? `/governance/meetings/${recordId}`
        : `/governance/proposals/${recordId}`,
    );
    await deps.sendToStaff(tx, asked.id, {
      subject: `${board}: a question or comment to read`,
      text: [
        `A trustee has written something about ${what}, and no one has answered yet.`,
        link === null
          ? 'Open Governance to read it and answer. The whole group sees both.'
          : `Read it and answer, where the whole group sees both:\n${link}`,
        unsaid,
      ].join('\n\n'),
    });
    return 'done';
  }

  // They have written there again since the answer, so they have seen it.
  if (answered < last((id) => id === asked.id)) return 'done';
  if (!(await stillReads(tx, boardId, asked.id))) return 'done';
  const organisation = await deps.organisation(tx);
  const { sent } = await deps.send(tx, {
    personId: asked.id,
    requestId,
    subject: `${board}: an answer for you`,
    text: [
      `You wrote something about ${what}, and ${organisation.name} has answered.`,
      'Read it here:',
      organisation.address(
        about === 'meeting' ? `/board/meetings/${recordId}` : `/board/proposals/${recordId}`,
      ),
      unsaid,
    ].join('\n\n'),
  });
  await deps.audit({
    action: `governance.${about}.${sent ? 'emailed' : 'email_not_sent'}`,
    entityId: recordId,
    subjectPartyId: asked.id,
  });
  return 'done';
}
