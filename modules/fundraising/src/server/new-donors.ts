// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Donors added to the shared record while gifts are recorded, from a file
// or from a payment service.

import { searchKey } from '@pixel-scientists/domain/platform';

import { fundraisingRefusals, type NewDonor } from '../contracts/index.ts';
import type { FundraisingContext, FundraisingDependencies, Tx } from './context.ts';

/** A name as it is compared: O’Brien is O'Brien, whichever apostrophe a file holds. */
const fullName = ({ firstName, lastName }: NewDonor): string =>
  searchKey(`${firstName} ${lastName}`);

/** What tells one new donor of a file from another. */
export const donorKey = ({ firstName, lastName, email }: NewDonor): string =>
  email === '' ? fullName({ firstName, lastName, email }) : email.toLowerCase();

/**
 * The people to add, each once, so two rows from one person are one person:
 * by email address, or by name for those without one.
 */
export async function addDonors(
  deps: FundraisingDependencies,
  tx: Tx,
  context: FundraisingContext,
  wanted: readonly NewDonor[],
): Promise<ReadonlyMap<string, string>> {
  // Two people can share an address, and a gift is never put down to the wrong one.
  const people = new Map<string, NewDonor>();
  for (const person of wanted) {
    const earlier = people.get(donorKey(person));
    if (earlier !== undefined && fullName(earlier) !== fullName(person)) {
      throw deps.refuse(409, fundraisingRefusals.addressHeld);
    }
    people.set(donorKey(person), person);
  }
  if (people.size === 0) return new Map();
  if (!deps.mayAddPeople(context)) throw deps.refuse(409, fundraisingRefusals.newPeople);
  const ids = new Map(
    await deps.byEmail(
      tx,
      [...people.values()].flatMap(({ email }) => (email === '' ? [] : [email.toLowerCase()])),
    ),
  );
  const names = await deps.supporters(tx, [...ids.values()]);
  for (const [key, person] of people) {
    const holder = ids.get(key);
    if (holder === undefined) ids.set(key, await deps.addPerson(tx, context, person));
    else if (searchKey(names.get(holder)?.name ?? '') !== fullName(person)) {
      throw deps.refuse(409, fundraisingRefusals.addressHeld);
    }
  }
  return ids;
}
