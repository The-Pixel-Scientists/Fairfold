// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When what a form holds of a party last changed, for refusing a save made
// from an older copy of it (ADR 0089). An organisation or a person is changed
// through several forms, each holding part of the record, so the time of a
// part is read from the value history, which every change of a field writes.
// Work on another part then refuses nothing. Each holds the record still for
// the save, locking in the order the save does.

import { lockLastChange } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/party';

import type { PartyKind } from '../contracts/index.ts';
import { partyState } from './records.ts';
import { partyMergeSet } from './subject-data.ts';
import { partyDb, type Tx } from './tables.ts';

/** When something nobody has changed yet last changed, so that the first change to it is checked too. */
const NEVER = new Date(0);

/** `own` is the values for the funder's own fields; `details` is what the record's contact or the person changes in the portal. */
type Part = 'own' | 'details';

export async function partChanged(
  tx: Tx,
  { id, kind }: { readonly id: string; readonly kind: PartyKind },
  part: Part,
): Promise<Date> {
  const row = await partyDb(tx)
    .selectFrom('party.value_history')
    .select((eb) => eb.fn.max('changed_at').as('at'))
    .where('party_id', '=', id)
    .where(
      (eb) => eb.cast<string>('field_id', 'text'),
      part === 'own' ? 'like' : 'not like',
      `${kind}.custom.%`,
    )
    // The address a person signs in with changes with their account, not on a form.
    .where('field_id', '<>', 'person.email')
    .executeTakeFirst();
  return row?.at ?? NEVER;
}

/** When each of a person's contact choices last changed: by them, by staff or by an unsubscribe. */
export async function choiceChanged(
  tx: Tx,
  personId: string | null,
): Promise<(choice: { readonly purpose: string; readonly channel: string }) => Date> {
  if (personId === null) return () => NEVER;
  const db = tx.$extendTables<Pick<DB, 'party.current_consent' | 'party.suppression'>>();
  const choices = await db
    .selectFrom('party.current_consent')
    .select(['purpose', 'channel', 'recorded_at'])
    .where('person_id', '=', personId)
    .execute();
  const stops = await db
    .selectFrom('party.suppression')
    .select(['purpose', 'channel', 'recorded_at'])
    .where('person_id', 'in', await partyMergeSet(tx, personId))
    .where('reason', '<>', 'bounced')
    .execute();
  return ({ purpose, channel }) =>
    [
      ...choices.filter((row) => row.purpose === purpose),
      // A stop for no one purpose is for all of them.
      ...stops.filter((row) => row.purpose === null || row.purpose === purpose),
    ]
      .filter((row) => row.channel === channel)
      .reduce((newest, { recorded_at: at }) => (at !== null && at > newest ? at : newest), NEVER);
}

/** The session's own person, or null before their first visit. */
async function ownPersonId(tx: Tx): Promise<string | null> {
  const row = await partyDb(tx)
    .selectFrom('app.membership as m')
    .innerJoin('party.person as p', 'p.user_id', 'm.user_id')
    .select('p.id')
    .where('m.id', '=', (eb) =>
      eb.cast<string>(
        eb.fn('nullif', [
          eb.fn('current_setting', [eb.val('app.membership_id'), eb.lit(true)]),
          eb.val(''),
        ]),
        'uuid',
      ),
    )
    .executeTakeFirst();
  return row?.id ?? null;
}

const tables = { organisation: 'party.organisation', person: 'party.person' } as const;

type Params = Readonly<Record<string, string>>;

/** The values for the funder's own fields, on the party the path names. */
const ownFields = (kind: PartyKind, param: string) => async (tx: Tx, params: Params) => {
  const id = params[param] ?? '';
  if ((await partyState(partyDb(tx), id, kind)) !== 'open') return null;
  await lockLastChange(tx, tables[kind], id);
  return partChanged(tx, { id, kind }, 'own');
};

/** For apps/api/src/modules.ts, as each route's `lastChange`. */
export const partyLastChanges = {
  organisationFields: ownFields('organisation', 'organisationId'),
  personFields: ownFields('person', 'personId'),

  identifier: async (tx: Tx, { organisationId = '', identifierId = '' }: Params) => {
    if ((await partyState(partyDb(tx), organisationId, 'organisation')) !== 'open') return null;
    return lockLastChange(tx, 'party.organisation_identifier', identifierId);
  },

  myOrganisation: async (tx: Tx, { organisationId = '' }: Params) => {
    if ((await lockLastChange(tx, 'party.organisation', organisationId)) === null) return null;
    return partChanged(tx, { id: organisationId, kind: 'organisation' }, 'details');
  },

  profile: async (tx: Tx) => {
    const id = await ownPersonId(tx);
    if (id === null) return null;
    await lockLastChange(tx, 'party.person', id);
    return partChanged(tx, { id, kind: 'person' }, 'details');
  },

  /** The one choice the body names, so that changing another refuses nothing. */
  preference: async (tx: Tx, _params: Params, body: unknown) => {
    const id = await ownPersonId(tx);
    if (id === null) return null;
    await lockLastChange(tx, 'party.person', id);
    return (await choiceChanged(tx, id))(
      body as { readonly purpose: string; readonly channel: string },
    );
  },
};
