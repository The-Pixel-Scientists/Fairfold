// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a trustee sees in the portal (#394, ADR 0069): their groups, those
// groups' meetings and decisions, and the policies in force. Everything is
// read through the groups they hold an open seat on today; a meeting of
// another group reads as missing. Draft minutes are not shown, and a
// decision comes without how each person voted.

import { addMonths, TRUSTEE_PAGE_SIZE } from '../contracts/index.ts';
import type {
  AttendanceStatus,
  CommentInput,
  MeetingStatus,
  Named,
  PolicyRead,
  TrusteeDecision,
  TrusteeDecisions,
  TrusteeDecisionsQuery,
  TrusteeHome,
  TrusteeMeeting,
  TrusteeMeetingRow,
  TrusteeMeetings,
  TrusteeMeetingsQuery,
} from '../contracts/index.ts';
import { tellStaff } from './comment-readers.ts';
import { commentsOnMeeting, writeComment } from './comments.ts';
import {
  governanceDb,
  matches,
  pageOf,
  type Args,
  type FilesContext,
  type GovernanceDependencies,
  type Personal,
  type Tx,
} from './context.ts';
import type { MeetingParams } from './meetings.ts';
import { packHandlers, type MeetingPack } from './pack.ts';
import { policyHandlers, type PolicyParams } from './policies.ts';
import { readSettings } from './settings.ts';
import { waitingFor } from './trustee-proposals.ts';
import { confirmAgainOn, confirmations, openSeats, trusteeOf, type Trustee } from './trustees.ts';

const boardsOf = (trustee: Trustee): Named[] => [
  ...new Map(
    trustee.seats.map((seat) => [seat.board_id, { id: seat.board_id, name: seat.name }]),
  ).values(),
];

export function trusteePageHandlers(deps: GovernanceDependencies) {
  const { meetingPack } = packHandlers(deps);
  const policies = policyHandlers(deps);
  const caller = ({ tx, context }: Args<unknown>) => trusteeOf(deps, tx, context.membership.id);

  async function meetingRows(
    tx: Tx,
    trustee: Trustee,
  ): Promise<{ readonly row: TrusteeMeetingRow; readonly minutes: string }[]> {
    const boards = new Map(boardsOf(trustee).map((board) => [board.id, board]));
    const rows = await governanceDb(tx)
      .selectFrom('governance.meeting as m')
      .select((eb) => [
        'm.id',
        'm.board_id',
        'm.title',
        eb.cast<string>('m.held_on', 'text').as('held_on'),
        'm.location',
        'm.status',
        'm.minutes_approved_at',
        eb
          .case()
          .when('m.minutes_approved_at', 'is not', null)
          .then(eb.ref('m.minutes'))
          .else('')
          .end()
          .as('minutes'),
        eb
          .selectFrom('governance.decision_record as d')
          .select(eb.fn.countAll<string>().as('count'))
          .whereRef('d.meeting_id', '=', 'm.id')
          .as('decisions'),
        eb
          .selectFrom('governance.meeting_attendance as a')
          .select('a.status')
          .whereRef('a.meeting_id', '=', 'm.id')
          .where('a.person_id', '=', trustee.personId)
          .as('attendance'),
      ])
      .where('m.board_id', 'in', [...boards.keys()])
      .orderBy('m.held_on', 'desc')
      .orderBy('m.id')
      .execute();
    return rows.map((row) => ({
      row: {
        id: row.id,
        board: boards.get(row.board_id) ?? { id: row.board_id, name: '' },
        title: row.title,
        heldOn: row.held_on,
        location: row.location,
        status: row.status as MeetingStatus,
        minutesApproved: row.minutes_approved_at !== null,
        decisions: Number(row.decisions ?? 0),
        attendance: row.attendance as AttendanceStatus | null,
      },
      minutes: row.minutes,
    }));
  }

  async function decisionsOf(tx: Tx, trustee: Trustee): Promise<TrusteeDecision[]> {
    const boards = new Map(boardsOf(trustee).map((board) => [board.id, board]));
    const rows = await governanceDb(tx)
      .selectFrom('governance.decision_record')
      .select((eb) => [
        'id',
        'board_id',
        'meeting_id',
        'title',
        'body',
        'outcome',
        eb.cast<string>('decided_on', 'text').as('decided_on'),
        'votes_for',
        'votes_against',
        'votes_abstained',
      ])
      .where('board_id', 'in', [...boards.keys()])
      .orderBy('decided_on', 'desc')
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      board: boards.get(row.board_id) ?? { id: row.board_id, name: '' },
      meetingId: row.meeting_id,
      title: row.title,
      text: row.body,
      outcome: row.outcome,
      decidedOn: row.decided_on,
      votes:
        row.votes_for === null || row.votes_against === null || row.votes_abstained === null
          ? null
          : { for: row.votes_for, against: row.votes_against, abstained: row.votes_abstained },
    }));
  }

  async function getTrusteeHome(args: Args<unknown>): Promise<TrusteeHome> {
    const { tx, context } = args;
    const trustee = await caller(args);
    const { today, personId, seats } = trustee;
    const [settings, everyMeeting, everySeat, library, confirmed, proposals, interests] =
      await Promise.all([
        readSettings(tx),
        meetingRows(tx, trustee),
        openSeats(tx, today),
        policies.getPolicyLibrary({ tx, context, input: undefined }),
        confirmations(tx, [personId]),
        waitingFor(tx, trustee),
        governanceDb(tx)
          .selectFrom('governance.declared_interest')
          .select((eb) => eb.fn.countAll<string>().as('count'))
          .where('person_id', '=', personId)
          .where((eb) => eb.or([eb('ended_on', 'is', null), eb('ended_on', '>', today)]))
          .executeTakeFirstOrThrow(),
      ]);
    const people = await deps.people(
      tx,
      everySeat.map((seat) => seat.person_id),
    );
    const confirmedOn = confirmed.get(personId) ?? null;
    const due = confirmAgainOn(confirmedOn, settings.interestsMonths);
    const meetings = everyMeeting.map(({ row }) => row);
    const lastYear = meetings.filter(
      (meeting) =>
        meeting.status === 'held' &&
        meeting.heldOn > addMonths(today, -12) &&
        meeting.heldOn <= today &&
        meeting.attendance !== null,
    );
    return {
      today,
      boards: seats.map((seat) => ({
        id: seat.board_id,
        name: seat.name,
        kind: seat.kind,
        description: seat.description,
        role: seat.role,
        startedOn: seat.started_on,
        termEndsOn: seat.term_ends_on,
        members: everySeat
          .filter((other) => other.board_id === seat.board_id)
          .map((other) => ({ name: people.get(other.person_id)?.name ?? null, role: other.role })),
      })),
      upcoming: meetings
        .filter((meeting) => meeting.status === 'planned' && meeting.heldOn >= today)
        .reverse()
        .slice(0, 5),
      proposals,
      policiesToRead: library.policies.filter((policy) => policy.asked && policy.readAt === null)
        .length,
      interests: Number(interests.count),
      confirmedOn,
      confirmationDue: due === null || due <= today,
      held: lastYear.length,
      present: lastYear.filter((meeting) => meeting.attendance === 'present').length,
    };
  }

  async function listTrusteeMeetings(
    args: Args<{ query: TrusteeMeetingsQuery }>,
  ): Promise<TrusteeMeetings> {
    const { board, when, page } = args.input.query;
    const trustee = await caller(args);
    const planned = (meeting: TrusteeMeetingRow) =>
      meeting.status === 'planned' && meeting.heldOn >= trustee.today;
    const found = (await meetingRows(args.tx, trustee))
      .map(({ row }) => row)
      .filter(
        (meeting) =>
          (board === undefined || meeting.board.id === board) &&
          (when === undefined || planned(meeting) === (when === 'planned')),
      );
    const shown = pageOf(when === 'planned' ? found.reverse() : found, TRUSTEE_PAGE_SIZE, page);
    return {
      meetings: shown.shown,
      total: shown.total,
      page: shown.page,
      pages: shown.pages,
      boards: boardsOf(trustee),
    };
  }

  /** Another group's meeting reads as missing. */
  async function ownMeeting(tx: Tx, trustee: Trustee, meetingId: string): Promise<void> {
    const meeting = await governanceDb(tx)
      .selectFrom('governance.meeting')
      .select('board_id')
      .where('id', '=', meetingId)
      .executeTakeFirst();
    if (!trustee.seats.some((seat) => seat.board_id === meeting?.board_id)) throw deps.notFound();
  }

  async function readMeeting(tx: Tx, trustee: Trustee, meetingId: string): Promise<TrusteeMeeting> {
    const found = (await meetingRows(tx, trustee)).find(({ row }) => row.id === meetingId);
    if (found === undefined) throw deps.notFound();
    const { row: meeting, minutes } = found;
    const [agenda, decisions, comments] = await Promise.all([
      governanceDb(tx)
        .selectFrom('governance.agenda_item')
        .select(['title', 'notes'])
        .where('meeting_id', '=', meeting.id)
        .orderBy('position')
        .execute(),
      decisionsOf(tx, trustee),
      commentsOnMeeting(deps, tx, meeting.id),
    ]);
    return {
      ...meeting,
      agenda,
      minutes: meeting.minutesApproved ? minutes : null,
      recorded: decisions.filter((decision) => decision.meetingId === meeting.id),
      comments: comments.map(({ personId, ...comment }) => ({
        ...comment,
        own: personId === trustee.personId,
      })),
      takesComments: meeting.status !== 'cancelled' && !meeting.minutesApproved,
    };
  }

  const getTrusteeMeeting = async (args: Args<MeetingParams>): Promise<TrusteeMeeting> =>
    readMeeting(args.tx, await caller(args), args.input.params.meetingId);

  async function commentOnTrusteeMeeting(
    args: Personal<MeetingParams & { body: CommentInput }>,
  ): Promise<TrusteeMeeting> {
    const { tx, context, input } = args;
    const { meetingId } = input.params;
    const trustee = await caller(args);
    await ownMeeting(tx, trustee, meetingId);
    const id = await writeComment(deps, tx, context, meetingId, input.body, trustee.personId);
    await context.audit.record({
      action: 'governance.meeting_comment.added',
      entityId: id,
      changes: { 'governance.meeting_comment.body': {} },
    });
    await tellStaff(deps, tx, context, { about: 'meeting', recordId: meetingId });
    return readMeeting(tx, trustee, meetingId);
  }

  /** The pack for one of their meetings; the API renders it. */
  async function trusteePack(args: Args<MeetingParams>): Promise<MeetingPack> {
    await ownMeeting(args.tx, await caller(args), args.input.params.meetingId);
    return meetingPack(args);
  }

  async function listTrusteeDecisions(
    args: Args<{ query: TrusteeDecisionsQuery }>,
  ): Promise<TrusteeDecisions> {
    const { search, board, page } = args.input.query;
    const trustee = await caller(args);
    const shown = pageOf(
      (await decisionsOf(args.tx, trustee)).filter(
        (decision) =>
          (board === undefined || decision.board.id === board) &&
          matches(search, decision.title, decision.text, decision.outcome),
      ),
      TRUSTEE_PAGE_SIZE,
      page,
    );
    return {
      decisions: shown.shown,
      total: shown.total,
      page: shown.page,
      pages: shown.pages,
      boards: boardsOf(trustee),
    };
  }

  /** The policies' own handlers, once the caller is known to be a trustee. */
  const asTrustee =
    <A extends Args<unknown>, R>(handler: (args: A) => Promise<R>) =>
    async (args: A): Promise<R> => {
      await caller(args);
      return handler(args);
    };

  return {
    getTrusteeHome,
    listTrusteeMeetings,
    getTrusteeMeeting,
    commentOnTrusteeMeeting,
    trusteePack,
    listTrusteeDecisions,
    getTrusteePolicies: asTrustee(policies.getPolicyLibrary),
    readTrusteePolicy: asTrustee(policies.readPolicy),
    downloadTrusteePolicy: asTrustee(
      (args: Args<PolicyParams> & { readonly context: FilesContext }) =>
        policies.downloadPolicy(args),
    ),
    confirmTrusteePolicyRead: asTrustee((args: Args<PolicyParams & { body: PolicyRead }>) =>
      policies.confirmPolicyRead(args),
    ),
  };
}
