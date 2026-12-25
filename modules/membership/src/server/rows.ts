// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading members: the row with its latest term, what each owes, and their
// name from the shared record. Everything that lists or shows a member goes
// through here, so a standing means one thing everywhere.

import type {
  MemberLabel,
  MemberStatus,
  MemberSummary,
  Party,
  Standing,
} from '../contracts/index.ts';
import { membershipDb, unique, type MembershipDependencies, type Tx } from './context.ts';
import { addDays } from '@pixel-scientists/domain/platform';
import { standingOf } from './terms.ts';

/** Every member with their grade and latest term. */
export const memberRows = (tx: Tx) =>
  membershipDb(tx)
    .selectFrom('membership.member as m')
    .innerJoin('membership.grade as g', 'g.id', 'm.grade_id')
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('membership.term as t')
          .select((term) => [
            't.id as term_id',
            't.starts_on',
            't.ends_on',
            term.cast<string>('t.starts_on', 'text').as('starts_text'),
            term.cast<string | null>('t.ends_on', 'text').as('ends_text'),
          ])
          .whereRef('t.member_id', '=', 'm.id')
          // Someone accepted again starts afresh: a term from before then is over and done with.
          .where((term) =>
            term.or([
              term('m.returned_on', 'is', null),
              term('t.ends_on', 'is', null),
              term('t.ends_on', '>=', term.ref('m.returned_on')),
            ]),
          )
          .orderBy('t.starts_on', 'desc')
          .limit(1)
          .as('last'),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      'm.id',
      'm.person_id',
      'm.organisation_id',
      'm.number',
      'm.status',
      'm.grade_id',
      'm.leaving_reason_id',
      'm.note',
      'm.created_at',
      'm.updated_at',
      'g.name as grade_name',
      eb.cast<string | null>('m.joined_on', 'text').as('joined_on'),
      eb.cast<string | null>('m.returned_on', 'text').as('returned_on'),
      eb.cast<string | null>('m.ended_on', 'text').as('ended_on'),
      eb.cast<string | null>(eb.cast('m.cleared_at', 'date'), 'text').as('cleared_on'),
      'last.term_id',
      'last.starts_text as term_starts_on',
      'last.ends_text as term_ends_on',
    ])
    .$narrowType<{ status: MemberStatus }>();

export type MemberRow = Awaited<
  ReturnType<ReturnType<typeof memberRows>['executeTakeFirstOrThrow']>
>;

/** The person or organisation a member row is about. */
export const partyIdOf = (
  row: Pick<MemberRow, 'person_id' | 'organisation_id'>,
): { kind: 'person' | 'organisation'; id: string } =>
  row.person_id === null
    ? { kind: 'organisation', id: row.organisation_id ?? '' }
    : { kind: 'person', id: row.person_id };

export const latestOf = (row: Pick<MemberRow, 'term_id' | 'term_ends_on'>) => ({
  had: row.term_id !== null,
  endsOn: row.term_ends_on,
});

export const standingFor = (row: MemberRow, today: string, graceDays: number): Standing =>
  standingOf(row.status, latestOf(row), today, graceDays);

/** Rows at one standing, in the database, so a list of thousands reads one page. */
export function atStanding(
  query: ReturnType<typeof memberRows>,
  standing: Standing,
  today: string,
  graceDays: number,
): ReturnType<typeof memberRows> {
  if (
    standing === 'applying' ||
    standing === 'lapsed' ||
    standing === 'left' ||
    standing === 'refused'
  ) {
    return query.where('m.status', '=', standing);
  }
  const members = query.where('m.status', '=', 'member');
  if (standing === 'unpaid') return members.where('last.term_id', 'is', null);
  const graceFrom = addDays(today, -graceDays);
  if (standing === 'late') {
    return members.where('last.ends_on', '<', today).where('last.ends_on', '>=', graceFrom);
  }
  if (standing === 'over') return members.where('last.ends_on', '<', graceFrom);
  return members
    .where('last.term_id', 'is not', null)
    .where((eb) => eb.or([eb('last.ends_on', 'is', null), eb('last.ends_on', '>=', today)]));
}

/** Members whose term ends within the organisation's time to renew. */
export const dueToRenew = (
  query: ReturnType<typeof memberRows>,
  today: string,
  renewDays: number,
): ReturnType<typeof memberRows> =>
  query
    .where('m.status', '=', 'member')
    .where('last.ends_on', '>=', today)
    .where('last.ends_on', '<=', addDays(today, renewDays));

export interface Owed {
  readonly owed: number;
  readonly overdue: number;
}

/** What each member still has to pay, and how much of it is past its day. */
export async function owedBy(
  tx: Tx,
  memberIds: readonly string[],
  today: string,
): Promise<ReadonlyMap<string, Owed>> {
  if (memberIds.length === 0) return new Map();
  const rows = await membershipDb(tx)
    .selectFrom('membership.charge as c')
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('membership.payment as p')
          .select((paid) => paid.fn.sum<string | null>('p.amount_minor').as('paid'))
          .whereRef('p.charge_id', '=', 'c.id')
          .as('got'),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      'c.member_id',
      'c.amount_minor',
      'got.paid',
      eb('c.due_on', '<', today).as('late'),
    ])
    .where('c.member_id', 'in', unique(memberIds))
    .where('c.status', '=', 'open')
    .execute();
  const found = new Map<string, Owed>();
  for (const row of rows) {
    const left = Math.max(0, Number(row.amount_minor) - Number(row.paid ?? 0));
    const so = found.get(row.member_id) ?? { owed: 0, overdue: 0 };
    found.set(row.member_id, {
      owed: so.owed + left,
      overdue: so.overdue + (row.late ? left : 0),
    });
  }
  return found;
}

export function memberReads(deps: MembershipDependencies) {
  /** The ids of member organisations with nobody named who is still their contact. */
  async function withoutContact(tx: Tx): Promise<string[]> {
    const db = membershipDb(tx);
    const organisations = await db
      .selectFrom('membership.member')
      .select(['id', 'organisation_id'])
      .where('status', '=', 'member')
      .where('organisation_id', 'is not', null)
      .execute();
    if (organisations.length === 0) return [];
    const current = await deps.contactsOf(
      tx,
      organisations.flatMap((row) => row.organisation_id ?? []),
    );
    const contacts = await db
      .selectFrom('membership.contact as c')
      .innerJoin('membership.member as m', 'm.id', 'c.member_id')
      .select(['c.member_id', 'm.organisation_id', 'c.person_id'])
      .where('m.status', '=', 'member')
      .execute();
    const reached = new Set(
      contacts
        .filter((row) => current.get(row.organisation_id ?? '')?.includes(row.person_id))
        .map((row) => row.member_id),
    );
    return organisations.filter((row) => !reached.has(row.id)).map((row) => row.id);
  }

  /** Each row's person or organisation, by the row's id. */
  async function parties(
    tx: Tx,
    rows: readonly Pick<MemberRow, 'id' | 'person_id' | 'organisation_id'>[],
  ): Promise<ReadonlyMap<string, Party>> {
    const people = await deps.people(
      tx,
      rows.flatMap((row) => row.person_id ?? []),
    );
    const organisations = await deps.organisations(
      tx,
      rows.flatMap((row) => row.organisation_id ?? []),
    );
    return new Map(
      rows.map((row) => {
        const { kind, id } = partyIdOf(row);
        const label = (kind === 'person' ? people : organisations).get(id);
        return [
          row.id,
          { id, kind, name: label?.name ?? null, current: label?.current ?? false },
        ] as const;
      }),
    );
  }

  /** What to call each member in another record. */
  async function labels(
    tx: Tx,
    memberIds: readonly string[],
  ): Promise<ReadonlyMap<string, MemberLabel>> {
    if (memberIds.length === 0) return new Map();
    const rows = await membershipDb(tx)
      .selectFrom('membership.member')
      .select(['id', 'person_id', 'organisation_id', 'number'])
      .where('id', 'in', unique(memberIds))
      .execute();
    const named = await parties(tx, rows);
    return new Map(
      rows.flatMap((row) => {
        const party = named.get(row.id);
        return party === undefined ? [] : [[row.id, { id: row.id, party, number: row.number }]];
      }),
    );
  }

  async function summaries(
    tx: Tx,
    rows: readonly MemberRow[],
    { today, graceDays }: { readonly today: string; readonly graceDays: number },
  ): Promise<MemberSummary[]> {
    const named = await parties(tx, rows);
    const owed = await owedBy(
      tx,
      rows.map((row) => row.id),
      today,
    );
    return rows.flatMap((row) => {
      const party = named.get(row.id);
      if (party === undefined) return [];
      return [
        {
          id: row.id,
          party,
          number: row.number,
          status: row.status,
          standing: standingFor(row, today, graceDays),
          grade: { id: row.grade_id, name: row.grade_name },
          joinedOn: row.joined_on,
          endsOn: row.term_ends_on,
          forLife: row.term_id !== null && row.term_ends_on === null,
          owedMinor: owed.get(row.id)?.owed ?? 0,
          overdueMinor: owed.get(row.id)?.overdue ?? 0,
        },
      ];
    });
  }

  /** A label for a member whose row is gone from view, so a list never loses a line. */
  const unknown = (id: string): MemberLabel => ({
    id,
    party: { id, kind: 'person', name: null, current: false },
    number: null,
  });

  /** One member, held until the request ends, or the answer a missing record gets. */
  async function hold(tx: Tx, memberId: string): Promise<MemberRow> {
    const [row] = await holdAll(tx, [memberId]);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /**
   * Several members held in an order no two requests can lock each other in.
   * They are read once held: a statement that waited for the lock would still
   * give the terms from before it, without one a payment has just started.
   */
  async function holdAll(tx: Tx, memberIds: readonly string[]): Promise<MemberRow[]> {
    const ids = unique(memberIds);
    await membershipDb(tx)
      .selectFrom('membership.member')
      .select('id')
      .where('id', 'in', ids)
      .orderBy('id')
      .forUpdate()
      .execute();
    return memberRows(tx).where('m.id', 'in', ids).orderBy('m.id').execute();
  }

  return { withoutContact, parties, labels, summaries, unknown, hold, holdAll };
}
