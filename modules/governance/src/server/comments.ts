// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a group and the staff who run it say to each other (ADR 0091), and
// the staff side of comments on a meeting's papers. A member of the group is
// named by their person, and staff by the account that wrote.

import { governanceRefusals } from '../contracts/index.ts';
import type { CommentInput, GroupComment, MeetingComments } from '../contracts/index.ts';
import { tellWhoAsked } from './comment-readers.ts';
import {
  governanceDb,
  iso,
  type Args,
  type GovernanceContext,
  type GovernanceDependencies,
  type Personal,
  type Tx,
} from './context.ts';
import type { MeetingParams } from './meetings.ts';

interface StoredComment {
  readonly id: string;
  readonly person_id: string | null;
  readonly body: string;
  readonly created_at: Date;
  readonly created_by: string;
}

/** Each comment with its writer's name and, for a member of the group, their person. */
export async function signed(
  deps: GovernanceDependencies,
  tx: Tx,
  rows: readonly StoredComment[],
): Promise<(GroupComment & { readonly personId: string | null })[]> {
  const [people, staff] = await Promise.all([
    deps.people(
      tx,
      rows.flatMap((row) => (row.person_id === null ? [] : [row.person_id])),
    ),
    deps.memberNames(
      tx,
      rows.flatMap((row) => (row.person_id === null ? [row.created_by] : [])),
    ),
  ]);
  return rows.map((row) => ({
    id: row.id,
    personId: row.person_id,
    name:
      row.person_id === null
        ? (staff.get(row.created_by) ?? null)
        : (people.get(row.person_id)?.name ?? null),
    staff: row.person_id === null,
    text: row.body,
    at: iso(row.created_at),
  }));
}

/** What was said about a meeting's papers, oldest first. */
export const commentsOnMeeting = async (deps: GovernanceDependencies, tx: Tx, meetingId: string) =>
  signed(
    deps,
    tx,
    await governanceDb(tx)
      .selectFrom('governance.meeting_comment')
      .select(['id', 'person_id', 'body', 'created_at', 'created_by'])
      .where('meeting_id', '=', meetingId)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
  );

/** Whether a meeting still takes comments, as the database asks it (migration 0478). */
export const takesComments = (status: string, approvedAt: Date | null): boolean =>
  status !== 'cancelled' && approvedAt === null;

/** Writes a comment, holding the meeting until the request ends, and answers its id. */
export async function writeComment(
  deps: GovernanceDependencies,
  tx: Tx,
  context: GovernanceContext,
  meetingId: string,
  { text }: CommentInput,
  personId: string | null,
): Promise<string> {
  const db = governanceDb(tx);
  const meeting = await db
    .selectFrom('governance.meeting')
    .select(['status', 'minutes_approved_at'])
    .where('id', '=', meetingId)
    .forShare()
    .executeTakeFirst();
  if (meeting === undefined) throw deps.notFound();
  if (!takesComments(meeting.status, meeting.minutes_approved_at)) {
    throw deps.refuse(409, governanceRefusals.noMoreComments);
  }
  const { id } = await db
    .insertInto('governance.meeting_comment')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      meeting_id: meetingId,
      person_id: personId,
      body: text,
      created_by: context.membership.id,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export function meetingCommentHandlers(deps: GovernanceDependencies) {
  async function getMeetingComments({ tx, input }: Args<MeetingParams>): Promise<MeetingComments> {
    const { meetingId } = input.params;
    const meeting = await governanceDb(tx)
      .selectFrom('governance.meeting')
      .select(['status', 'minutes_approved_at'])
      .where('id', '=', meetingId)
      .executeTakeFirst();
    if (meeting === undefined) throw deps.notFound();
    const comments = await commentsOnMeeting(deps, tx, meetingId);
    return {
      comments: comments.map(({ id, name, staff, text, at }) => ({ id, name, staff, text, at })),
      open: takesComments(meeting.status, meeting.minutes_approved_at),
    };
  }

  async function commentOnMeeting(
    args: Personal<MeetingParams & { body: CommentInput }>,
  ): Promise<MeetingComments> {
    const { tx, context, input } = args;
    const { meetingId } = input.params;
    await writeComment(deps, tx, context, meetingId, input.body, null);
    await context.audit.record({
      action: 'governance.meeting.commented',
      entityId: meetingId,
      changes: { 'governance.meeting_comment.body': {} },
    });
    await tellWhoAsked(deps, tx, context, { about: 'meeting', recordId: meetingId });
    return getMeetingComments(args);
  }

  return { getMeetingComments, commentOnMeeting };
}
