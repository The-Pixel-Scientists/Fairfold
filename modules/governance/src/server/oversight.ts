// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Governance across every group (#188): the decision register, who came to
// each meeting, how often each member comes, and terms of office that end
// soon. Names come through the party module and are never stored here.
// Saving a meeting's attendance replaces it whole, as a decision's votes are.

import type { AuditChanges } from '@pixel-scientists/db';
import { searchKey } from '@pixel-scientists/domain/platform';

import {
  governanceMessages,
  MAX_REGISTER,
  OVERVIEW_MEETINGS,
  TERM_WARNING_DAYS,
  type AttendanceInput,
  type AttendanceStatus,
  type BoardAttendance,
  type DecisionRegister,
  type GovernanceOverview,
  type MeetingAttendance,
  type OverviewMeeting,
  type RegisterQuery,
  type TermsEnding,
} from '../contracts/index.ts';
import { openBoard, readBoardRow } from './boards.ts';
import {
  addDays,
  daysBetween,
  fieldProblem,
  governanceDb,
  iso,
  todayFor,
  type Args,
  type BoardParams,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';
import { delegationsEnding } from './delegations.ts';
import { lockMeeting, type MeetingParams } from './meetings.ts';
import { selectMembers, toMember } from './members.ts';
import { answersTo, inOrder, selectProposals, toRow } from './proposal-rows.ts';
import { openSeats } from './trustees.ts';

/** How many decisions the register reads before its search narrows them. */
const SCAN = 5000;

/** The same date a year earlier; 29 February becomes 28 February. */
const yearBefore = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const earlier = new Date(Date.UTC(year - 1, month - 1, day));
  if (earlier.getUTCMonth() !== month - 1) earlier.setUTCDate(0);
  return earlier.toISOString().slice(0, 10);
};

/** Who is recorded differently now, a line each. People are named by id, as a seat's event names them. */
function attendanceChanges(
  before: readonly { readonly personId: string; readonly status: string }[],
  after: AttendanceInput['attendance'],
): AuditChanges {
  const was = new Map(before.map(({ personId, status }) => [personId, status]));
  const is = new Map(after.map(({ personId, status }) => [personId, status]));
  const changed = [...new Set([...was.keys(), ...is.keys()])].filter(
    (personId) => was.get(personId) !== is.get(personId),
  );
  // The log takes 20 lines at most, so more are run together and none is lost.
  const lines = (of: ReadonlyMap<string, string>) => {
    const said = changed.flatMap((id) => (of.has(id) ? [`${id}: ${of.get(id) ?? ''}`] : []));
    return said.length > 20 ? said.join(', ') : said;
  };
  return changed.length === 0
    ? {}
    : { 'governance.meeting_attendance.status': { before: lines(was), after: lines(is) } };
}

export function oversightHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);
  const today = (tx: Tx) => todayFor(deps, tx);

  async function getDecisionRegister({
    tx,
    input,
  }: Args<{ query: RegisterQuery }>): Promise<DecisionRegister> {
    const { q, boardId, from, to } = input.query;
    let query = governanceDb(tx)
      .selectFrom('governance.decision_record as d')
      .innerJoin('governance.board as b', 'b.id', 'd.board_id')
      .select((eb) => [
        'd.id',
        'd.board_id',
        'b.name as board_name',
        'd.meeting_id',
        'd.title',
        'd.outcome',
        eb.cast<string>('d.decided_on', 'text').as('decided_on'),
        'd.votes_for',
        'd.votes_against',
        'd.votes_abstained',
      ]);
    if (boardId !== undefined) query = query.where('d.board_id', '=', boardId);
    if (from !== undefined) query = query.where('d.decided_on', '>=', from);
    if (to !== undefined) query = query.where('d.decided_on', '<=', to);
    const rows = await query
      .orderBy('d.decided_on', 'desc')
      .orderBy('d.created_at', 'desc')
      .orderBy('d.id')
      .limit(SCAN)
      .execute();
    const subjects =
      rows.length === 0
        ? []
        : await governanceDb(tx)
            .selectFrom('governance.decision_subject')
            .select(['decision_id', 'organisation_id'])
            .where(
              'decision_id',
              'in',
              rows.map((row) => row.id),
            )
            .orderBy('created_at')
            .orderBy('id')
            .execute();
    const names = await deps.organisations(tx, [
      ...new Set(subjects.map((subject) => subject.organisation_id)),
    ]);
    const needle = searchKey(q ?? '');
    const entries = rows
      .map((row) => ({
        id: row.id,
        boardId: row.board_id,
        boardName: row.board_name,
        meetingId: row.meeting_id,
        title: row.title,
        outcome: row.outcome,
        decidedOn: row.decided_on,
        votes:
          row.votes_for === null || row.votes_against === null || row.votes_abstained === null
            ? null
            : { for: row.votes_for, against: row.votes_against, abstained: row.votes_abstained },
        subjects: subjects
          .filter((subject) => subject.decision_id === row.id)
          .map((subject) => ({
            id: subject.organisation_id,
            name: names.get(subject.organisation_id) ?? null,
          })),
      }))
      .filter(
        (entry) =>
          needle === '' ||
          searchKey(
            [
              entry.title,
              entry.outcome,
              entry.boardName,
              ...entry.subjects.map((s) => s.name ?? ''),
            ].join('\n'),
          ).includes(needle),
      );
    return {
      decisions: entries.slice(0, MAX_REGISTER),
      truncated: entries.length > MAX_REGISTER || rows.length === SCAN,
    };
  }

  async function meetingRow(tx: Tx, meetingId: string) {
    const row = await governanceDb(tx)
      .selectFrom('governance.meeting')
      .select((eb) => [
        'id',
        'board_id',
        eb.cast<string>('held_on', 'text').as('held_on'),
        'created_at',
      ])
      .where('id', '=', meetingId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  const recordedOn = (tx: Tx, meetingId: string) =>
    governanceDb(tx)
      .selectFrom('governance.meeting_attendance')
      .select(['person_id', 'status', 'created_at'])
      .where('meeting_id', '=', meetingId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();

  /**
   * When attendance was last recorded. Each save writes every row again, so
   * it is the newest row's. Where nobody is recorded it is when the meeting
   * was made, which a copy read before the rows were taken out does not match.
   */
  const attendanceTime = (meeting: { created_at: Date }, rows: readonly { created_at: Date }[]) =>
    rows.reduce((last, row) => (row.created_at > last ? row.created_at : last), meeting.created_at);

  /** The same, with the meeting held as the save holds it, or null where there is no meeting. */
  async function attendanceChanged(tx: Tx, meetingId: string): Promise<Date | null> {
    if ((await lockMeeting(tx, meetingId, 'update')) === undefined) return null;
    const [meeting, rows] = [await meetingRow(tx, meetingId), await recordedOn(tx, meetingId)];
    return attendanceTime(meeting, rows);
  }

  async function readAttendance(tx: Tx, meetingId: string): Promise<MeetingAttendance> {
    const meeting = await meetingRow(tx, meetingId);
    const seats = await selectMembers(governanceDb(tx))
      .where('board_id', '=', meeting.board_id)
      .where((eb) =>
        eb.and([
          eb.or([eb('started_on', 'is', null), eb('started_on', '<=', meeting.held_on)]),
          eb.or([eb('ended_on', 'is', null), eb('ended_on', '>=', meeting.held_on)]),
        ]),
      )
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const recorded = await recordedOn(tx, meetingId);
    const status = new Map(recorded.map((row) => [row.person_id, row.status as AttendanceStatus]));
    const roles = new Map<string, string>();
    for (const seat of seats) if (!roles.has(seat.person_id)) roles.set(seat.person_id, seat.role);
    const ids = [...new Set([...roles.keys(), ...status.keys()])];
    const people = await deps.people(tx, ids);
    return {
      people: ids.map((personId) => ({
        personId,
        personName: people.get(personId)?.name ?? null,
        role: roles.get(personId) ?? null,
        status: status.get(personId) ?? null,
      })),
      updatedAt: iso(attendanceTime(meeting, recorded)),
    };
  }

  const getMeetingAttendance = ({ tx, input }: Args<MeetingParams>) =>
    readAttendance(tx, input.params.meetingId);

  async function setMeetingAttendance({
    tx,
    context,
    input,
  }: Args<MeetingParams & { body: AttendanceInput }>): Promise<MeetingAttendance> {
    const { meetingId } = input.params;
    const locked = await lockMeeting(tx, meetingId, 'update');
    if (locked === undefined) throw deps.notFound();
    await openBoard(deps, tx, locked.board_id);
    const { attendance } = input.body;
    const people = await deps.people(
      tx,
      attendance.map(({ personId }) => personId),
    );
    if (attendance.some(({ personId }) => !people.has(personId))) {
      throw field('attendance', governanceMessages.person);
    }
    const before = await recordedOn(tx, meetingId);
    const db = governanceDb(tx);
    await db
      .deleteFrom('governance.meeting_attendance')
      .where('meeting_id', '=', meetingId)
      .execute();
    if (attendance.length > 0) {
      await db
        .insertInto('governance.meeting_attendance')
        .values((eb) =>
          attendance.map(({ personId, status }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            meeting_id: meetingId,
            person_id: personId,
            status,
            recorded_by: context.membership.id,
          })),
        )
        .execute();
    }
    await context.audit.record({
      action: 'governance.meeting.attendance_recorded',
      entityId: meetingId,
      changes: attendanceChanges(
        before.map((row) => ({ personId: row.person_id, status: row.status })),
        attendance,
      ),
    });
    return readAttendance(tx, meetingId);
  }

  async function getBoardAttendance({ tx, input }: Args<BoardParams>): Promise<BoardAttendance> {
    const { boardId } = input.params;
    if ((await readBoardRow(tx, boardId)) === undefined) throw deps.notFound();
    const since = yearBefore(await today(tx));
    const held = await governanceDb(tx)
      .selectFrom('governance.meeting')
      .select('id')
      .where('board_id', '=', boardId)
      .where('status', '=', 'held')
      .where('held_on', '>=', since)
      .execute();
    const rows =
      held.length === 0
        ? []
        : await governanceDb(tx)
            .selectFrom('governance.meeting_attendance')
            .select((eb) => ['person_id', 'status', eb.fn.countAll<string>().as('count')])
            .where(
              'meeting_id',
              'in',
              held.map((meeting) => meeting.id),
            )
            .groupBy(['person_id', 'status'])
            .execute();
    const people = new Map<string, { present: number; apologies: number; absent: number }>();
    for (const row of rows) {
      const counts = people.get(row.person_id) ?? { present: 0, apologies: 0, absent: 0 };
      counts[row.status as AttendanceStatus] += Number(row.count);
      people.set(row.person_id, counts);
    }
    return {
      since,
      held: held.length,
      people: [...people.entries()].map(([personId, counts]) => ({ personId, ...counts })),
    };
  }

  async function listTermsEnding({ tx }: Args<unknown>): Promise<TermsEnding> {
    const day = await today(tx);
    const rows = await selectMembers(governanceDb(tx))
      .where('ended_on', 'is', null)
      .where('term_ends_on', 'is not', null)
      .where('term_ends_on', '<=', addDays(day, TERM_WARNING_DAYS))
      .orderBy('term_ends_on')
      .orderBy('id')
      .execute();
    const boards = new Map(
      (rows.length === 0
        ? []
        : await governanceDb(tx)
            .selectFrom('governance.board')
            .select(['id', 'name'])
            .where('id', 'in', [...new Set(rows.map((row) => row.board_id))])
            .execute()
      ).map((board) => [board.id, board.name]),
    );
    const people = await deps.people(
      tx,
      rows.map((row) => row.person_id),
    );
    return {
      seats: rows.flatMap((row) =>
        row.term_ends_on === null
          ? []
          : [
              {
                ...toMember(row, people),
                boardName: boards.get(row.board_id) ?? '',
                termEndsOn: row.term_ends_on,
                daysLeft: daysBetween(day, row.term_ends_on),
              },
            ],
      ),
    };
  }

  /** The next meetings, the meetings still to finish and this year's counts (#243). */
  async function getGovernanceOverview({ tx }: Args<unknown>): Promise<GovernanceOverview> {
    const day = await today(tx);
    const db = governanceDb(tx);
    const meetings = db
      .selectFrom('governance.meeting as m')
      .innerJoin('governance.board as b', 'b.id', 'm.board_id')
      .select((eb) => [
        'm.id',
        'm.board_id',
        'b.name as board_name',
        'm.title',
        eb.cast<string>('m.held_on', 'text').as('held_on'),
        'm.status',
        eb
          .selectFrom('governance.decision_record as d')
          .select(eb.fn.countAll<string>().as('count'))
          .whereRef('d.meeting_id', '=', 'm.id')
          .as('decisions'),
      ]);
    // Held, or planned for a day now past, and not cancelled: its decisions
    // and minutes are still open until the minutes are approved.
    const unfinished = meetings
      .where('m.status', '!=', 'cancelled')
      .where('m.minutes_approved_at', 'is', null)
      .where((eb) => eb.or([eb('m.status', '=', 'held'), eb('m.held_on', '<', day)]));
    const yearStart = `${day.slice(0, 4)}-01-01`;
    const proposals = selectProposals(db)
      .where('p.status', '=', 'open')
      .where('b.archived_at', 'is', null)
      .execute();
    const [upcoming, open, openCount, year, ending, undecided, seats] = await Promise.all([
      meetings
        .where('m.status', '=', 'planned')
        .where('m.held_on', '>=', day)
        .orderBy('m.held_on')
        .orderBy('m.id')
        .limit(OVERVIEW_MEETINGS)
        .execute(),
      unfinished.orderBy('m.held_on').orderBy('m.id').limit(OVERVIEW_MEETINGS).execute(),
      db
        .selectFrom('governance.meeting as m')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('m.status', '!=', 'cancelled')
        .where('m.minutes_approved_at', 'is', null)
        .where((eb) => eb.or([eb('m.status', '=', 'held'), eb('m.held_on', '<', day)]))
        .executeTakeFirstOrThrow(),
      db
        .selectFrom('governance.meeting as m')
        .leftJoin('governance.decision_record as d', 'd.meeting_id', 'm.id')
        .select((eb) => [
          eb.fn.count<string>('m.id').distinct().as('meetings'),
          eb.fn.count<string>('d.id').as('decisions'),
        ])
        .where('m.status', '=', 'held')
        .where('m.held_on', '>=', yearStart)
        .where('m.held_on', '<=', day)
        .executeTakeFirstOrThrow(),
      delegationsEnding(deps, tx, day),
      proposals,
      openSeats(tx, day),
    ]);
    const answers = await answersTo(tx, undecided);
    const line = (row: (typeof upcoming)[number]): OverviewMeeting => ({
      id: row.id,
      boardId: row.board_id,
      boardName: row.board_name,
      title: row.title,
      heldOn: row.held_on,
      status: row.status as OverviewMeeting['status'],
      decisionCount: Number(row.decisions ?? 0),
    });
    return {
      today: day,
      upcoming: upcoming.map(line),
      unfinished: open.map(line),
      unfinishedCount: Number(openCount.count),
      proposals: inOrder(undecided).map((stored) => {
        const { id, title, closesOn, answered, asked } = toRow(stored, answers, seats);
        return { id, title, boardName: stored.board_name, closesOn, answered, asked };
      }),
      meetingsThisYear: Number(year.meetings),
      decisionsThisYear: Number(year.decisions),
      delegationsEnding: ending,
    };
  }

  return {
    getGovernanceOverview,
    getDecisionRegister,
    getMeetingAttendance,
    setMeetingAttendance,
    attendanceChanged,
    getBoardAttendance,
    listTermsEnding,
  };
}
