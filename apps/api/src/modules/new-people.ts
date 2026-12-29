// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People a tool adds to the shared record while it takes in a file, such as
// the donors of a bank's export or an organisation's members. They are added
// as in the address book: under the same permission, with the same checks
// and the same audit event.

import { searchKey, toLookFor } from '@pixel-scientists/domain/platform';
import { partyNewRecords, peopleByEmail, peopleByIds } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';
import type { ModuleDependencies } from './types.ts';

/** What a member needs to add someone to the shared record. */
const ADD_PEOPLE = 'crm.records.manage';

interface Caller {
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
}

interface NewPerson {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
}

/** The request's audit writer, as the shared record's own server sees it. */
interface PartyCaller {
  readonly audit: {
    record(event: {
      readonly action: 'party.person.created';
      readonly entityId: string;
      readonly subjectPartyId: string;
      readonly changes: Readonly<Record<string, Record<string, never>>>;
    }): Promise<void>;
  };
}

const nameOf = ({ firstName, lastName }: NewPerson): string =>
  `${firstName.trim()} ${lastName.trim()}`;
/** O’Brien in a file is the O'Brien on record, whichever apostrophe each was typed with. */
const sameName = (person: NewPerson, name: string | null | undefined): boolean =>
  name !== null && name !== undefined && searchKey(nameOf(person)) === searchKey(name);

export function newPeople(platform: ModuleDependencies['platform']) {
  const records = partyNewRecords({
    forbidden: platform.forbidden,
    invalid: () => platform.refuse(400, 'One of the new people is not valid. Check the file.'),
  });

  /** Adds a person and answers with their id. An empty address is somebody who has none. */
  async function add(tx: TenantTransaction, context: Caller, person: NewPerson): Promise<string> {
    const { firstName, lastName, email } = person;
    const id = await records.create(
      tx,
      {
        kind: 'person',
        input: { givenName: firstName, familyName: lastName, email: email === '' ? null : email },
      },
      { membershipId: context.membership.id, permission: ADD_PEOPLE },
    );
    // The context is the request's own, whose audit takes any module's
    // actions; the tool that calls this sees it narrowed to its own.
    await (context as unknown as PartyCaller).audit.record({
      action: 'party.person.created',
      entityId: id,
      subjectPartyId: id,
      changes: {
        'party.person.given_name': {},
        'party.person.family_name': {},
        ...(email === '' ? {} : { 'party.person.email': {} }),
      },
    });
    return id;
  }

  return {
    mayAdd: (context: Caller): boolean => context.membership.permissions.has(ADD_PEOPLE),
    add,
    /**
     * The id of each of these people, adding the ones whose address nobody
     * has. Two people can share a name, so nobody without an address is taken
     * for another. Two can share an address as well: somebody whose address a
     * person of another name has already, on record or earlier in the file, is
     * left out, for the caller to refuse.
     */
    addEach: async <Person extends NewPerson>(
      tx: TenantTransaction,
      context: Caller,
      people: readonly Person[],
    ): Promise<ReadonlyMap<Person, string>> => {
      const added = new Map<Person, string>();
      const held = await peopleByEmail(tx, toLookFor(people.map(({ email }) => email)));
      const names = await peopleByIds(tx, [...held.values()]);
      const here = new Map<string, Person>();
      for (const person of people) {
        const email = person.email.trim().toLowerCase();
        const holder = held.get(email);
        if (holder !== undefined && !sameName(person, names.get(holder)?.name)) continue;
        const earlier = here.get(email);
        if (earlier !== undefined && !sameName(person, nameOf(earlier))) continue;
        const id =
          holder ??
          (earlier === undefined ? undefined : added.get(earlier)) ??
          (await add(tx, context, person));
        if (email !== '') here.set(email, person);
        added.set(person, id);
      }
      return added;
    },
  };
}
