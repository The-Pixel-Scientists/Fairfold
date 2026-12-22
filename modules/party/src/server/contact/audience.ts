// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people a message could go to, for a module that sends to an audience
// (ADR 0033) or shows who may be written to. They only read, in the caller's tenant transaction, and
// answer person ids: never an address. None decides who is contacted:
// the send path asks `mayContact()` about each person at the moment of
// sending.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/party';

import type { ConsentChannel, ConsentPurpose } from '../../contracts/index.ts';

type Tx = Transaction<unknown>;

const partyDb = (tx: Tx) => tx.$extendTables<Omit<DB, never>>();

/**
 * The people whose latest consent for the purpose on the channel is given,
 * in id order, at most `limit`.
 */
export async function consentedPeople(
  tx: Tx,
  consent: { readonly purpose: ConsentPurpose; readonly channel: ConsentChannel },
  limit: number,
): Promise<readonly string[]> {
  const rows = await partyDb(tx)
    .selectFrom('party.current_consent')
    .select('person_id')
    .where('purpose', '=', consent.purpose)
    .where('channel', '=', consent.channel)
    .where('state', '=', 'given')
    .orderBy('person_id')
    .limit(limit)
    .execute();
  return rows.flatMap(({ person_id: id }) => (id === null ? [] : [id]));
}

/**
 * The current contacts of the organisations, each once, in id order, at
 * most `limit`: a person with a `contact_for` link that has not ended.
 */
export async function currentContacts(
  tx: Tx,
  organisationIds: readonly string[],
  limit: number,
): Promise<readonly string[]> {
  if (organisationIds.length === 0) return [];
  const rows = await partyDb(tx)
    .selectFrom('party.relationship')
    .select('subject_id')
    .distinct()
    .where('type', '=', 'contact_for')
    .where('ends_on', 'is', null)
    .where('object_id', 'in', [...organisationIds])
    .orderBy('subject_id')
    .limit(limit)
    .execute();
  return rows.map(({ subject_id: id }) => id);
}

/** The current contacts of each organisation, in id order; one with none is left out. */
export async function contactsOfEach(
  tx: Tx,
  organisationIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (organisationIds.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.relationship')
    .select(['object_id', 'subject_id'])
    .distinct()
    .where('type', '=', 'contact_for')
    .where('ends_on', 'is', null)
    .where('object_id', 'in', [...new Set(organisationIds)])
    .orderBy('subject_id')
    .execute();
  const found = new Map<string, string[]>();
  for (const { object_id: organisation, subject_id: person } of rows) {
    found.set(organisation, [...(found.get(organisation) ?? []), person]);
  }
  return found;
}

/** Someone's latest choice about one purpose on one channel. */
export interface ConsentAnswer {
  readonly personId: string;
  readonly purpose: ConsentPurpose;
  readonly channel: ConsentChannel;
  /** True only while consent is given and they have not asked for that channel to stop. */
  readonly allowed: boolean;
}

/** What each person last said about the purposes, for a page that shows it. No answer, no row. */
export async function consentAnswers(
  tx: Tx,
  personIds: readonly string[],
  purposes: readonly ConsentPurpose[],
): Promise<readonly ConsentAnswer[]> {
  if (personIds.length === 0 || purposes.length === 0) return [];
  const rows = await partyDb(tx)
    .selectFrom('party.current_consent')
    .select(['person_id', 'purpose', 'channel', 'state', 'suppressed'])
    .where('person_id', 'in', [...new Set(personIds)])
    .where('purpose', 'in', [...new Set(purposes)])
    .execute();
  return rows.flatMap(({ person_id: personId, purpose, channel, state, suppressed }) =>
    personId === null || purpose === null || channel === null
      ? []
      : [
          {
            personId,
            purpose,
            channel: channel as ConsentChannel,
            allowed: state === 'given' && suppressed !== true,
          },
        ],
  );
}
