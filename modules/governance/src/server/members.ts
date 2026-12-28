// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The seat routes' handlers: who sits on a group. The person comes from the
// shared record and is checked there; names are read through the party
// module and never stored here. An archived group's seats change no more.
// Audit events name the group, the role and the term, and have the person
// as their subject.

import {
  governanceMessages,
  governanceRefusals,
  type Member,
  type MemberInput,
  type MemberList,
  type SeatList,
  type MemberUpdate,
} from '../contracts/index.ts';
import { openBoard, readBoardRow } from './boards.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  iso,
  isTaken,
  type Args,
  type BoardParams,
  type GovernanceDb,
  type GovernanceDependencies,
  type PersonLabel,
  type Tx,
} from './context.ts';

export interface MemberParams {
  readonly params: { readonly memberId: string };
}

/** Seats with their dates as text, so no time zone touches them. */
export const selectMembers = (db: GovernanceDb) =>
  db
    .selectFrom('governance.board_member')
    .select((eb) => [
      'id',
      'board_id',
      'person_id',
      'role',
      eb.cast<string | null>('started_on', 'text').as('started_on'),
      eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      eb.cast<string | null>('term_ends_on', 'text').as('term_ends_on'),
      'created_at',
      'updated_at',
    ]);

export type MemberRow = Awaited<
  ReturnType<ReturnType<typeof selectMembers>['executeTakeFirstOrThrow']>
>;

export const toMember = (row: MemberRow, people: ReadonlyMap<string, PersonLabel>): Member => ({
  id: row.id,
  boardId: row.board_id,
  personId: row.person_id,
  personName: people.get(row.person_id)?.name ?? null,
  role: row.role,
  startedOn: row.started_on,
  endedOn: row.ended_on,
  termEndsOn: row.term_ends_on,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const written = ({ role, startedOn, endedOn, termEndsOn }: MemberUpdate) => ({
  role,
  started_on: startedOn,
  ended_on: endedOn,
  term_ends_on: termEndsOn ?? null,
});

/** Refuses a seat over the same days as another the person has on the group. One may start the day the last ended. */
async function refuseOverlap(
  deps: GovernanceDependencies,
  tx: Tx,
  seat: { boardId: string; personId: string; except?: string },
  { startedOn, endedOn }: Pick<MemberUpdate, 'startedOn' | 'endedOn'>,
): Promise<void> {
  const others = (
    await selectMembers(tx)
      .where('board_id', '=', seat.boardId)
      .where('person_id', '=', seat.personId)
      .execute()
  ).filter((other) => other.id !== seat.except);
  const before = (from: string | null, to: string | null) =>
    from === null || to === null || from < to;
  if (endedOn === null && others.some((other) => other.ended_on === null)) {
    throw deps.refuse(409, governanceRefusals.alreadySits);
  }
  if (
    others.some((other) => before(startedOn, other.ended_on) && before(other.started_on, endedOn))
  ) {
    throw deps.refuse(409, governanceRefusals.sitsThen);
  }
}

/** The ids of everyone who sits, or sat, on the group. */
export async function everSatOn(tx: Tx, boardId: string): Promise<ReadonlySet<string>> {
  const rows = await governanceDb(tx)
    .selectFrom('governance.board_member')
    .select('person_id')
    .where('board_id', '=', boardId)
    .execute();
  return new Set(rows.map((row) => row.person_id));
}

export function memberHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function readMember(tx: Tx, memberId: string, lock = false): Promise<MemberRow> {
    const query = selectMembers(governanceDb(tx)).where('id', '=', memberId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  const named = async (tx: Tx, row: MemberRow): Promise<Member> =>
    toMember(row, await deps.people(tx, [row.person_id]));

  async function listMembers({ tx, input }: Args<BoardParams>): Promise<MemberList> {
    const { boardId } = input.params;
    if ((await readBoardRow(tx, boardId)) === undefined) throw deps.notFound();
    const rows = await selectMembers(governanceDb(tx))
      .where('board_id', '=', boardId)
      .orderBy((eb) => eb('ended_on', 'is not', null))
      .orderBy('ended_on', 'desc')
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    const people = await deps.people(
      tx,
      rows.map((row) => row.person_id),
    );
    return { members: rows.map((row) => toMember(row, people)) };
  }

  /** Every seat one person holds or held, open ones first, each with its group's name. */
  async function listSeats({ tx, input }: Args<{ query: { person: string } }>): Promise<SeatList> {
    const db = governanceDb(tx);
    const rows = await selectMembers(db)
      .where('person_id', '=', input.query.person)
      .orderBy((eb) => eb('ended_on', 'is not', null))
      .orderBy('ended_on', 'desc')
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    if (rows.length === 0) return { seats: [] };
    const [people, boards] = await Promise.all([
      deps.people(tx, [input.query.person]),
      db
        .selectFrom('governance.board')
        .select(['id', 'name'])
        .where('id', 'in', [...new Set(rows.map((row) => row.board_id))])
        .execute(),
    ]);
    const names = new Map(boards.map((board) => [board.id, board.name]));
    return {
      seats: rows.map((row) => ({
        ...toMember(row, people),
        boardName: names.get(row.board_id) ?? '',
      })),
    };
  }

  /** For a replay of the add: the seat as it reads now. */
  const getMember = async ({ tx, input }: Args<MemberParams>): Promise<Member> =>
    named(tx, await readMember(tx, input.params.memberId));

  async function addMember({
    tx,
    context,
    input,
  }: Args<BoardParams & { body: MemberInput }>): Promise<Member> {
    const actor = context.membership.id;
    const { boardId } = input.params;
    const { personId } = input.body;
    await openBoard(deps, tx, boardId);
    const person = (await deps.people(tx, [personId])).get(personId);
    if (person === undefined) throw field('personId', governanceMessages.person);
    if (!person.current) throw deps.refuse(409, governanceRefusals.personGone);
    await refuseOverlap(deps, tx, { boardId, personId }, input.body);
    const values = written(input.body);
    let id: string;
    try {
      ({ id } = await governanceDb(tx)
        .insertInto('governance.board_member')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          board_id: boardId,
          person_id: personId,
          ...values,
          created_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isTaken(error)) throw deps.refuse(409, governanceRefusals.alreadySits);
      throw error;
    }
    await context.audit.record({
      action: 'governance.board_member.added',
      entityId: id,
      changes: changesBetween('governance.board_member', {}, { board_id: boardId, ...values }),
    });
    return named(tx, await readMember(tx, id));
  }

  async function updateMember({
    tx,
    context,
    input,
  }: Args<MemberParams & { body: MemberUpdate }>): Promise<Member> {
    const { memberId } = input.params;
    const found = await readMember(tx, memberId, true);
    await openBoard(deps, tx, found.board_id);
    const values = written(input.body);
    const changes = changesBetween('governance.board_member', { ...found }, values);
    if (Object.keys(changes).length === 0) return named(tx, found);
    // Seats kept from before this rule can still have anything else about them changed.
    if (
      'governance.board_member.started_on' in changes ||
      'governance.board_member.ended_on' in changes
    ) {
      await refuseOverlap(
        deps,
        tx,
        { boardId: found.board_id, personId: found.person_id, except: memberId },
        input.body,
      );
    }
    try {
      await governanceDb(tx)
        .updateTable('governance.board_member')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', memberId)
        .execute();
    } catch (error) {
      if (isTaken(error)) throw deps.refuse(409, governanceRefusals.alreadySits);
      throw error;
    }
    await context.audit.record({
      action: 'governance.board_member.changed',
      entityId: memberId,
      changes,
    });
    return named(tx, await readMember(tx, memberId));
  }

  async function removeMember({ tx, context, input }: Args<MemberParams>): Promise<undefined> {
    const { memberId } = input.params;
    const found = await readMember(tx, memberId, true);
    await openBoard(deps, tx, found.board_id);
    // Before the delete: the event's subject is read from the row.
    await context.audit.record({
      action: 'governance.board_member.removed',
      entityId: memberId,
      changes: {
        'governance.board_member.board_id': { before: found.board_id },
        'governance.board_member.role': { before: found.role },
      },
    });
    await governanceDb(tx)
      .deleteFrom('governance.board_member')
      .where('id', '=', memberId)
      .execute();
    return undefined;
  }

  return { listMembers, listSeats, getMember, addMember, updateMember, removeMember };
}
