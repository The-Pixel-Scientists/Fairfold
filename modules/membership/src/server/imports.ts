// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Members brought in from a file. A first request says what each row looks
// like: who it is on the shared record, and whether they are a member
// already. A second adds the ones the person kept, each with the term they
// are in. Nobody is asked to pay for that term, and nothing is sent. The
// file itself never reaches the server.

import { toLookFor, whoIs } from '@pixel-scientists/domain/platform';

import type {
  Done,
  MemberImport,
  MemberImportCheck,
  MemberImportChecked,
  MemberStatus,
  PartyKind,
} from '../contracts/index.ts';
import { billing } from './billing.ts';
import {
  helpers,
  membershipDb,
  unique,
  type Args,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { memberHandlers } from './members.ts';
import { gradesById, suits } from './settings.ts';

export function importHandlers(deps: MembershipDependencies) {
  const { refuse, field, today: todayFor } = helpers(deps);
  const bills = billing(deps);
  const { bringIn, checkTerm } = memberHandlers(deps);

  /** Where each of these stands, for the ones membership has a record of. */
  async function heldAmong(
    tx: Tx,
    kind: PartyKind,
    partyIds: readonly string[],
  ): Promise<ReadonlyMap<string, MemberStatus>> {
    if (partyIds.length === 0) return new Map();
    const column = kind === 'person' ? 'person_id' : 'organisation_id';
    const rows = await membershipDb(tx)
      .selectFrom('membership.member')
      .select([`${column} as party_id`, 'status'])
      .where(column, 'in', [...partyIds])
      .execute();
    return new Map(
      rows.flatMap((row) =>
        row.party_id === null ? [] : [[row.party_id, row.status as MemberStatus] as const],
      ),
    );
  }

  /** The numbers among these that a member has. */
  async function taken(tx: Tx, numbers: readonly string[]): Promise<ReadonlySet<string>> {
    if (numbers.length === 0) return new Set();
    const rows = await membershipDb(tx)
      .selectFrom('membership.member')
      .select('number')
      .where('number', 'in', unique(numbers))
      .execute();
    return new Set(rows.flatMap(({ number }) => number ?? []));
  }

  const namesOf = (tx: Tx, kind: PartyKind, ids: readonly string[]) =>
    (kind === 'person' ? deps.people : deps.organisations)(tx, ids);

  async function checkMemberImport({
    tx,
    input: { body },
  }: Args<{ body: MemberImportCheck }>): Promise<MemberImportChecked> {
    await bills.rulesNow(tx);
    const { kind, rows } = body;
    const byEmail =
      kind === 'person'
        ? await deps.peopleByEmail(tx, toLookFor(rows.map(({ email }) => email)))
        : new Map<string, string>();
    const byName = await deps.partiesNamed(tx, kind, toLookFor(rows.map(({ name }) => name)));
    const matched = rows.map((row) => whoIs(row, byEmail, byName));
    const ids = unique(matched.flatMap(({ id }) => id ?? []));
    const names = await namesOf(tx, kind, ids);
    const held = await heldAmong(tx, kind, ids);
    const numbers = await taken(
      tx,
      rows.flatMap(({ number }) => number ?? []),
    );
    return {
      rows: matched.map(({ id, by }, index) => {
        const found = id === null ? undefined : names.get(id);
        const number = rows[index]?.number ?? null;
        const party =
          id === null || found?.current !== true ? null : { id, name: found.name ?? '' };
        return {
          party,
          by: party === null && by !== 'several' ? 'none' : by,
          held: party === null ? null : (held.get(party.id) ?? null),
          numberTaken: number !== null && numbers.has(number),
        };
      }),
    };
  }

  /**
   * Adds the members kept. Anyone membership has a record of already is left
   * as they are and counted, so a file sent twice adds nobody twice.
   */
  async function importMembers({
    tx,
    context,
    input: { body },
  }: Args<{ body: MemberImport }>): Promise<Done> {
    await bills.rulesNow(tx);
    const { kind, rows } = body;
    const at = (index: number) => `rows.${String(index)}.`;
    if (kind === 'organisation' && rows.some(({ newPerson }) => newPerson !== null)) {
      throw field(
        `${at(rows.findIndex(({ newPerson }) => newPerson !== null))}partyId`,
        'noOrganisation',
      );
    }
    const grades = await gradesById(tx);
    const today = await todayFor(tx);
    const found = await namesOf(tx, kind, unique(rows.flatMap(({ partyId }) => partyId ?? [])));
    rows.forEach((row, index) => {
      const grade = grades.get(row.gradeId);
      if (grade === undefined || grade.archived) throw field(`${at(index)}gradeId`, 'gradeGone');
      if (!suits(grade.who, kind)) throw field(`${at(index)}gradeId`, 'gradeWho');
      if (row.partyId !== null && found.get(row.partyId)?.current !== true) {
        throw field(`${at(index)}partyId`, kind === 'person' ? 'noPerson' : 'noOrganisation');
      }
      checkTerm(today, row, at(index));
    });
    const strangers = rows.flatMap(({ newPerson }) => newPerson ?? []);
    if (strangers.length > 0 && !deps.mayAddPeople(context)) throw refuse('newPeople');
    const added = await deps.addPeople(tx, context, strangers);
    const who = rows.map(({ partyId, newPerson }, index) => {
      if (newPerson === null) return partyId;
      const id = added.get(newPerson);
      if (id === undefined) throw field(`${at(index)}newPerson.email`, 'addressHeld');
      return id;
    });
    const here = new Set(
      (
        await heldAmong(
          tx,
          kind,
          who.flatMap((id) => id ?? []),
        )
      ).keys(),
    );
    // They apply on the portal, as anyone does, and somebody else answers.
    const self = await deps.personFor(tx, context.session.userId);
    const wanted = rows.flatMap((row, index) => {
      const partyId = who[index] ?? null;
      if (partyId === null || here.has(partyId)) return [];
      if (partyId === self) throw field(`${at(index)}partyId`, 'ownRecord');
      here.add(partyId);
      return [{ ...row, partyId, index }];
    });
    const used = new Set(
      await taken(
        tx,
        wanted.flatMap(({ number }) => number ?? []),
      ),
    );
    for (const { number, index } of wanted) {
      if (number === null) continue;
      if (used.has(number)) throw field(`${at(index)}number`, 'numberTaken');
      used.add(number);
    }
    // Those with a number of their own go first, so no one else is given it.
    const inOrder = [
      ...wanted.filter(({ number }) => number !== null),
      ...wanted.filter(({ number }) => number === null),
    ];
    for (const { partyId, gradeId, number, joinedOn, startsOn, endsOn } of inOrder) {
      await bringIn(tx, context, {
        kind,
        partyId,
        gradeId,
        number,
        joinedOn,
        startsOn,
        endsOn,
        note: '',
      });
    }
    return { done: wanted.length, skipped: rows.length - wanted.length };
  }

  return { checkMemberImport, importMembers };
}
