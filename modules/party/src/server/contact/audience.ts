// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people a message could go to, for a module that sends to an audience
// (ADR 0033). Both only read, in the caller's tenant transaction, and
// answer person ids: never an address. Neither decides who is contacted:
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

/** Who is a current contact of which of the organisations, each pair once. */
export async function contactLinks(
  tx: Tx,
  organisationIds: readonly string[],
): Promise<readonly { readonly organisationId: string; readonly personId: string }[]> {
  if (organisationIds.length === 0) return [];
  const rows = await partyDb(tx)
    .selectFrom('party.relationship')
    .select(['object_id', 'subject_id'])
    .distinct()
    .where('type', '=', 'contact_for')
    .where('ends_on', 'is', null)
    .where('object_id', 'in', [...new Set(organisationIds)])
    .execute();
  return rows.map((row) => ({ organisationId: row.object_id, personId: row.subject_id }));
}
