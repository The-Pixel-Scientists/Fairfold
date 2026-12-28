// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The meeting routes' handlers. A change sends the whole agenda and the
// server replaces it. Once the minutes are approved the meeting changes no
// more, which the database also refuses. Audit events name what changed,
// never the minutes, the place or an agenda item's words.

import {
  governanceMessages,
  governanceRefusals,
  type Meeting,
  type MeetingInput,
  type MeetingList,
  type MeetingStatus,
  type MeetingUpdate,
} from '../contracts/index.ts';
import { openBoard, readBoardRow } from './boards.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  iso,
  todayFor,
  type Args,
  type BoardParams,
  type GovernanceDb,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';

export interface MeetingParams {
  readonly params: { readonly meetingId: string };
}

/** Meetings with their date as text, so no time zone touches it. */
const selectMeetings = (db: GovernanceDb) =>
  db
    .selectFrom('governance.meeting as m')
    .select((eb) => [
      'm.id',
      'm.board_id',
      'm.title',
      eb.cast<string>('m.held_on', 'text').as('held_on'),
      'm.location',
      'm.status',
      'm.minutes',
      'm.minutes_approved_at',
      'm.created_at',
      'm.updated_at',
    ]);

type MeetingRow = Awaited<ReturnType<ReturnType<typeof selectMeetings>['executeTakeFirstOrThrow']>>;

const summary = (row: MeetingRow) => ({
  id: row.id,
  boardId: row.board_id,
  title: row.title,
  heldOn: row.held_on,
  location: row.location,
  status: row.status as MeetingStatus,
  minutesApprovedAt: row.minutes_approved_at === null ? null : iso(row.minutes_approved_at),
});

type Agenda = MeetingInput['agenda'];

const sameAgenda = (before: Agenda, after: Agenda): boolean =>
  before.length === after.length &&
  before.every(
    (item, index) => item.title === after[index]?.title && item.notes === after[index].notes,
  );

/** The meeting's row, locked against a change or an approval until the request ends. */
export function lockMeeting(tx: Tx, meetingId: string, lock: 'update' | 'share') {
  const query = governanceDb(tx)
    .selectFrom('governance.meeting')
    .select(['id', 'board_id', 'minutes_approved_at'])
    .where('id', '=', meetingId);
  return (lock === 'update' ? query.forUpdate() : query.forShare()).executeTakeFirst();
}

export function meetingHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  const readAgenda = (db: GovernanceDb, meetingId: string) =>
    db
      .selectFrom('governance.agenda_item')
      .select(['id', 'title', 'notes'])
      .where('meeting_id', '=', meetingId)
      .orderBy('position')
      .execute();

  async function readMeeting(tx: Tx, meetingId: string): Promise<Meeting> {
    const db = governanceDb(tx);
    const row = await selectMeetings(db).where('m.id', '=', meetingId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return {
      ...summary(row),
      minutes: row.minutes,
      agenda: await readAgenda(db, meetingId),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  async function writeAgenda(db: GovernanceDb, meetingId: string, agenda: Agenda) {
    await db.deleteFrom('governance.agenda_item').where('meeting_id', '=', meetingId).execute();
    if (agenda.length === 0) return;
    await db
      .insertInto('governance.agenda_item')
      .values((eb) =>
        agenda.map(({ title, notes }, position) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          meeting_id: meetingId,
          position,
          title,
          notes,
        })),
      )
      .execute();
  }

  async function listMeetings({ tx, input }: Args<BoardParams>): Promise<MeetingList> {
    const { boardId } = input.params;
    if ((await readBoardRow(tx, boardId)) === undefined) throw deps.notFound();
    const db = governanceDb(tx);
    const rows = await selectMeetings(db)
      .where('m.board_id', '=', boardId)
      .orderBy('m.held_on', 'desc')
      .orderBy('m.id', 'desc')
      .execute();
    const counts = new Map(
      (
        await db
          .selectFrom('governance.decision_record')
          .select((eb) => ['meeting_id', eb.fn.countAll<string>().as('count')])
          .where('board_id', '=', boardId)
          .where('meeting_id', 'is not', null)
          .groupBy('meeting_id')
          .execute()
      ).map((row) => [row.meeting_id, Number(row.count)]),
    );
    const comments = new Map(
      (
        await db
          .selectFrom('governance.meeting_comment as c')
          .innerJoin('governance.meeting as m', 'm.id', 'c.meeting_id')
          .select((eb) => ['c.meeting_id', eb.fn.countAll<string>().as('count')])
          .where('m.board_id', '=', boardId)
          .groupBy('c.meeting_id')
          .execute()
      ).map((row) => [row.meeting_id, Number(row.count)]),
    );
    return {
      meetings: rows.map((row) => ({
        ...summary(row),
        decisionCount: counts.get(row.id) ?? 0,
        commentCount: comments.get(row.id) ?? 0,
      })),
    };
  }

  const getMeeting = ({ tx, input }: Args<MeetingParams>): Promise<Meeting> =>
    readMeeting(tx, input.params.meetingId);

  async function createMeeting({
    tx,
    context,
    input,
  }: Args<{ body: MeetingInput }>): Promise<Meeting> {
    const db = governanceDb(tx);
    const actor = context.membership.id;
    const { boardId, title, heldOn, location, agenda } = input.body;
    const board = await readBoardRow(tx, boardId, 'share');
    if (board === undefined || board.archived_at !== null) {
      throw field('boardId', governanceMessages.board);
    }
    const { id } = await db
      .insertInto('governance.meeting')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        board_id: boardId,
        title,
        held_on: heldOn,
        location,
        created_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await writeAgenda(db, id, agenda);
    await context.audit.record({
      action: 'governance.meeting.planned',
      entityId: id,
      changes: {
        'governance.meeting.board_id': { after: boardId },
        'governance.meeting.title': { after: title },
        'governance.meeting.held_on': { after: heldOn },
      },
    });
    return readMeeting(tx, id);
  }

  async function updateMeeting({
    tx,
    context,
    input,
  }: Args<MeetingParams & { body: MeetingUpdate }>): Promise<Meeting> {
    const { meetingId } = input.params;
    const db = governanceDb(tx);
    const locked = await lockMeeting(tx, meetingId, 'update');
    if (locked === undefined) throw deps.notFound();
    if (locked.minutes_approved_at !== null) throw deps.refuse(409, governanceRefusals.approved);
    await openBoard(deps, tx, locked.board_id);

    const before = await readMeeting(tx, meetingId);
    const { title, heldOn, location, status, minutes, agenda } = input.body;
    if (
      status === 'held' &&
      (before.status !== 'held' || before.heldOn !== heldOn) &&
      heldOn > (await todayFor(deps, tx))
    ) {
      throw deps.refuse(409, governanceRefusals.notYetHeld, [
        { field: 'body.heldOn', message: governanceRefusals.notYetHeld },
      ]);
    }
    const changes = changesBetween(
      'governance.meeting',
      {
        title: before.title,
        held_on: before.heldOn,
        location: before.location,
        status: before.status,
        minutes: before.minutes,
      },
      { title, held_on: heldOn, location, status, minutes },
      ['location', 'minutes'],
    );
    const agendaChanged = !sameAgenda(before.agenda, agenda);
    if (Object.keys(changes).length === 0 && !agendaChanged) return before;

    if (agendaChanged) {
      await writeAgenda(db, meetingId, agenda);
      changes['governance.agenda_item.title'] = {};
    }
    await db
      .updateTable('governance.meeting')
      .set({
        title,
        held_on: heldOn,
        location,
        status,
        minutes,
        updated_by: context.membership.id,
      })
      .where('id', '=', meetingId)
      .execute();
    await context.audit.record({
      action: 'governance.meeting.changed',
      entityId: meetingId,
      changes,
    });
    return readMeeting(tx, meetingId);
  }

  async function approveMinutes({ tx, context, input }: Args<MeetingParams>): Promise<Meeting> {
    const { meetingId } = input.params;
    const locked = await lockMeeting(tx, meetingId, 'update');
    if (locked === undefined) throw deps.notFound();
    const meeting = await readMeeting(tx, meetingId);
    // Approving twice answers the approved meeting.
    if (meeting.minutesApprovedAt !== null) return meeting;
    if (meeting.status !== 'held' || meeting.minutes === '') {
      throw deps.refuse(409, governanceRefusals.notHeld);
    }
    await governanceDb(tx)
      .updateTable('governance.meeting')
      .set({
        // The database sets the time itself.
        minutes_approved_at: new Date(),
        minutes_approved_by: context.membership.id,
        updated_by: context.membership.id,
      })
      .where('id', '=', meetingId)
      .execute();
    await context.audit.record({
      action: 'governance.meeting.minutes_approved',
      entityId: meetingId,
    });
    return readMeeting(tx, meetingId);
  }

  return { listMeetings, getMeeting, createMeeting, updateMeeting, approveMinutes };
}
