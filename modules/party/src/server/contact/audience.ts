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

/** Parties merged into another: what is theirs now is asked of the record that was kept. */
const mergedAway = (tx: Tx) =>
  partyDb(tx).selectFrom('party.party').select('id').where('status', '=', 'merged');

/**
 * The people whose latest consent for the purpose on the channel is given,
 * in id order, at most `limit`. A record merged into another is not one.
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
    .where('person_id', 'not in', mergedAway(tx))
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
    .where('subject_id', 'not in', mergedAway(tx))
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
    .where('subject_id', 'not in', mergedAway(tx))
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
    .where('person_id', 'not in', mergedAway(tx))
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

/** What a mailing service is told about somebody (ADR 0131), and when their record last changed. */
export interface ServiceContact {
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly changedAt: Date;
}

/** People asked about in one query. */
const BATCH = 1000;

/** Those of these people who are on record with an email address, in any order. */
export async function serviceContacts(
  tx: Tx,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, ServiceContact>> {
  const found = new Map<string, ServiceContact>();
  for (let start = 0; start < personIds.length; start += BATCH) {
    const rows = await partyDb(tx)
      .selectFrom('party.person as person')
      .innerJoin('party.party as party', 'party.id', 'person.id')
      .select([
        'person.id',
        'person.email',
        'person.given_name',
        'person.family_name',
        'person.updated_at',
      ])
      .where('person.id', 'in', personIds.slice(start, start + BATCH))
      .where('party.status', 'in', ['active', 'archived'])
      .execute();
    for (const row of rows) {
      if (row.email === null || row.email === '') continue;
      found.set(row.id, {
        email: row.email,
        firstName: row.given_name,
        lastName: row.family_name,
        changedAt: row.updated_at,
      });
    }
  }
  return found;
}

/** When each of these people last agreed to the purpose by email, for those who agree to it now. */
export async function lastAgreed(
  tx: Tx,
  personIds: readonly string[],
  purpose: ConsentPurpose,
): Promise<ReadonlyMap<string, Date>> {
  if (personIds.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.current_consent')
    .select(['person_id', 'recorded_at'])
    .where('person_id', 'in', [...new Set(personIds)])
    .where('purpose', '=', purpose)
    .where('channel', '=', 'email')
    .where('state', '=', 'given')
    .where('person_id', 'not in', mergedAway(tx))
    .execute();
  return new Map(
    rows.flatMap(({ person_id: id, recorded_at: at }) =>
      id === null || at === null ? [] : [[id, at] as const],
    ),
  );
}
