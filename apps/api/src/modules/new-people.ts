// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People a tool adds to the shared record while it takes in a file, such as
// the donors of a bank's export or an organisation's members. They are added
// as in the address book: under the same permission, with the same checks
// and the same audit event.

import { partyNewRecords } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';
import type { ModuleDependencies } from './types.ts';

/** What a member needs to add someone to the shared record. */
const ADD_PEOPLE = 'crm.records.manage';

interface Caller {
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<string> };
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

export function newPeople(platform: ModuleDependencies['platform']) {
  const records = partyNewRecords({
    forbidden: platform.forbidden,
    invalid: () => platform.refuse(400, 'One of the new people is not valid. Check the file.'),
  });
  return {
    mayAdd: (context: Caller): boolean => context.membership.permissions.has(ADD_PEOPLE),
    /** Adds a person and answers with their id. An empty address is somebody who has none. */
    add: async (
      tx: TenantTransaction,
      context: Caller,
      person: { readonly firstName: string; readonly lastName: string; readonly email: string },
    ): Promise<string> => {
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
    },
  };
}
