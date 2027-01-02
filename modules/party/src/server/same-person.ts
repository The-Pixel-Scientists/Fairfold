// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Other records in use that may be one person's (#1227). An export or an
// erasure reaches the record chosen and those merged into it, so staff are
// told of any other first. It is a suggestion, as every duplicate is (ADR
// 0025): nothing is merged, exported or erased for being listed here. Every
// address and name in the merge set counts, since a merge keeps only one.

import type { SamePersonRecords } from '../contracts/index.ts';
import { NOT_GONE } from './duplicates.ts';
import { partyMergeSet } from './subject-data.ts';
import { partyDb, type Tx } from './tables.ts';

/** The most records one answer holds. */
const CAP = 20;

interface Named {
  readonly given_name: string | null;
  readonly family_name: string | null;
}

/** Both names, or null: a given name alone is too common to say anything. */
const fullName = ({ given_name: given, family_name: family }: Named): string | null =>
  given === null || family === null ? null : `${given} ${family}`.toLowerCase();

/** The records, those with the same address first. Null for an id that is no person here. */
export async function samePersonRecords(
  tx: Tx,
  personId: string,
): Promise<SamePersonRecords | null> {
  const db = partyDb(tx);
  const set = await partyMergeSet(tx, personId);
  const own = await db
    .selectFrom('party.person as person')
    .innerJoin('party.party as party', 'party.id', 'person.id')
    .select(['person.id', 'given_name', 'family_name', 'email', 'party.status'])
    .where('person.id', 'in', set)
    .execute();
  if (!own.some(({ id }) => id === personId)) return null;
  // An erased record says nothing of whose it was.
  const known = own.filter(({ status }) => status !== 'erased');
  const emails = new Set(known.flatMap(({ email }) => (email === null ? [] : [email])));
  const names = new Set(known.flatMap((row) => fullName(row) ?? []));
  if (emails.size === 0 && names.size === 0) return { records: [], more: false };

  const found = await db
    .selectFrom('party.person as person')
    .innerJoin('party.party as party', 'party.id', 'person.id')
    .select(['person.id', 'given_name', 'family_name', 'email'])
    .where('person.id', 'not in', set)
    .where('party.status', 'not in', NOT_GONE)
    .where((eb) => {
      const name = eb.fn<string>('lower', [
        eb.fn('concat_ws', [eb.val(' '), eb.ref('given_name'), eb.ref('family_name')]),
      ]);
      return eb.or([
        ...(emails.size === 0 ? [] : [eb('email', 'in', [...emails])]),
        ...(names.size === 0
          ? []
          : [
              eb.and([
                eb('given_name', 'is not', null),
                eb('family_name', 'is not', null),
                eb(name, 'in', [...names]),
              ]),
            ]),
      ]);
    })
    .orderBy((eb) =>
      eb
        .case()
        .when('email', 'in', [...emails, ''])
        .then(0)
        .else(1)
        .end(),
    )
    .orderBy('person.id')
    .limit(CAP + 1)
    .execute();

  return {
    records: found.slice(0, CAP).map((row) => ({
      id: row.id,
      name: [row.given_name, row.family_name].filter(Boolean).join(' ') || (row.email ?? ''),
      sameEmail: row.email !== null && emails.has(row.email),
      sameName: names.has(fullName(row) ?? ''),
    })),
    more: found.length > CAP,
  };
}
