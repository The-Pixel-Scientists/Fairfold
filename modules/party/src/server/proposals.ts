// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a person reads a change an agent proposes to an organisation's or a
// person's details (ADR 0082). The routes in record-handlers.ts make the
// change; this says what the record holds now, in the form their bodies take.

import type { Proposable } from '@pixel-scientists/domain/api';

import {
  legalForms,
  type LegalForm,
  type OrganisationDetailsInput,
  type ProfileInput,
} from '../contracts/index.ts';
import type { PartyContext } from './handlers.ts';
import { managedOrganisation, managedPerson, partyState } from './records.ts';
import { partyDb, type Tx } from './tables.ts';

interface Dependencies {
  readonly notFound: () => Error;
}

type Some<T> = { readonly [Key in keyof T]?: T[Key] | undefined };

const address = (value: unknown): string => {
  const { line1, line2, town, postcode, countryCode } = value as Record<string, string | null>;
  return [line1, line2, town, postcode, countryCode]
    .filter((part) => part !== null && part !== undefined && part !== '')
    .join(', ');
};

export function partyProposals({ notFound }: Dependencies) {
  /**
   * Holds the party against a merge, and its details against another edit,
   * until the request ends: the edit forms take turns for the row they
   * write. A merged or erased party is gone.
   */
  async function open(tx: Tx, id: string, kind: 'organisation' | 'person'): Promise<void> {
    const db = partyDb(tx);
    if ((await partyState(db, id, kind)) !== 'open') throw notFound();
    await db
      .selectFrom(kind === 'organisation' ? 'party.organisation' : 'party.person')
      .select('id')
      .where('id', '=', id)
      .forNoKeyUpdate()
      .execute();
  }

  const organisation: Proposable<
    Tx,
    PartyContext,
    { readonly organisationId: string },
    Some<OrganisationDetailsInput>,
    OrganisationDetailsInput
  > = {
    async read({ tx, params: { organisationId } }) {
      await open(tx, organisationId, 'organisation');
      const found = await managedOrganisation(tx, organisationId);
      if (found === null) throw notFound();
      const { name, legalForm, registeredAddress, website } = found;
      return {
        record: {
          id: organisationId,
          label: name,
          path: `/crm/organisations/${organisationId}`,
          partyId: organisationId,
        },
        now: {
          name,
          legalForm,
          registeredAddress: { ...registeredAddress, line2: registeredAddress.line2 ?? '' },
          website: website ?? '',
        },
      };
    },
    becomes: (now, change) => ({
      ...now,
      ...change,
      ...(change.registeredAddress === undefined
        ? {}
        : {
            registeredAddress: {
              ...change.registeredAddress,
              line2: change.registeredAddress.line2 ?? '',
            },
          }),
    }),
    words: ({ values }) =>
      Promise.resolve({
        ...(Object.hasOwn(values, 'legalForm')
          ? { legalForm: legalForms[values['legalForm'] as LegalForm] }
          : {}),
        ...(Object.hasOwn(values, 'registeredAddress')
          ? { registeredAddress: address(values['registeredAddress']) }
          : {}),
      }),
  };

  const person: Proposable<
    Tx,
    PartyContext,
    { readonly personId: string },
    Some<ProfileInput>,
    ProfileInput
  > = {
    async read({ tx, params: { personId } }) {
      await open(tx, personId, 'person');
      const found = await managedPerson(tx, personId);
      if (found === null) throw notFound();
      const { givenName, familyName, phone } = found;
      return {
        record: {
          id: personId,
          label: `${givenName} ${familyName}`,
          path: `/crm/people/${personId}`,
          partyId: personId,
        },
        now: { givenName, familyName, phone: phone ?? '' },
      };
    },
  };

  return { organisation, person };
}
