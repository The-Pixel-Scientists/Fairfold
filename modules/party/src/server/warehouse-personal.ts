// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People's names and contact details and organisations' addresses, for a
// funder that has chosen to send them to its own warehouse (#368). The
// platform calls these only after it has read that choice, in the caller's
// transaction, and keeps nothing they return. Somebody erased, or merged
// into another record, is left out.

import type { PersonalContribution } from '@pixel-scientists/domain/warehouse';

import type { Tx } from './tables.ts';

type PersonalSources = {
  'party.party': { id: string; status: string };
  'party.person': {
    id: string;
    given_name: string | null;
    family_name: string | null;
    email: string | null;
    phone: string | null;
  };
  'party.organisation': {
    id: string;
    address_line1: string;
    address_line2: string | null;
    address_town: string;
    address_postcode: string;
    address_country_code: string;
  };
};

export const partyPersonalData: PersonalContribution<Tx> = {
  person_details: (tx) =>
    tx
      .$extendTables<PersonalSources>()
      .selectFrom('party.person as person')
      .innerJoin('party.party as party', 'party.id', 'person.id')
      .select([
        'person.id as person_id',
        'person.given_name',
        'person.family_name',
        'person.email',
        'person.phone',
      ])
      .where('party.status', 'not in', ['merged', 'erased'])
      .orderBy('person.id')
      .execute(),
  organisation_address: (tx) =>
    tx
      .$extendTables<PersonalSources>()
      .selectFrom('party.organisation as organisation')
      .innerJoin('party.party as party', 'party.id', 'organisation.id')
      .select([
        'organisation.id as organisation_id',
        'organisation.address_line1',
        'organisation.address_line2',
        'organisation.address_town as town',
        'organisation.address_postcode as postcode',
        'organisation.address_country_code as country_code',
      ])
      .where('party.status', 'not in', ['merged', 'erased'])
      .orderBy('organisation.id')
      .execute(),
};
