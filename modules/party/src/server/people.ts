// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People: the person made from an account (ADR 0017), their consent history,
// and the reads other modules make. Every function runs in the caller's
// transaction, so row-level security keeps it inside the tenant.

import type { Id } from '@pixel-scientists/domain';
import { consoleRoleSchema } from '@pixel-scientists/domain/platform/team';

import type { Consent, ContactDetails, PersonName } from '../contracts/index.ts';
import { nameKeyOf, namesFound, namesWanted } from './name-key.ts';
import { partyDb, type PartyDb, type Tx } from './tables.ts';

export async function personIdForUser(tx: Tx, userId: string): Promise<Id | null> {
  const row = await partyDb(tx)
    .selectFrom('party.person')
    .select('id')
    .where('user_id', '=', userId)
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * The person for an account in this tenant, made from the account's own
 * details if there is none. It never links an existing person by name or
 * email (ADR 0017). `created` tells the caller to write the audit event.
 */
export async function ensurePersonForUser(
  tx: Tx,
  account: { readonly userId: string; readonly email: string },
): Promise<{ readonly personId: Id; readonly created: boolean }> {
  const existing = await personIdForUser(tx, account.userId);
  if (existing !== null) return { personId: existing, created: false };

  // Two first requests from one account must not each add a party.
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn('pg_advisory_xact_lock', [
          eb.fn('hashtextextended', [eb.val(`party.person:${account.userId}`), eb.val(0)]),
        ])
        .as('locked'),
    )
    .execute();
  const raced = await personIdForUser(tx, account.userId);
  if (raced !== null) return { personId: raced, created: false };

  const db = partyDb(tx);
  const party = await db
    .insertInto('party.party')
    .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), kind: 'person' }))
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('party.person')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      id: party.id,
      email: account.email.trim().toLowerCase(),
      user_id: account.userId,
    }))
    .execute();
  return { personId: party.id, created: true };
}

/** Display names by account id, for the accounts that have a person here. */
export async function peopleByUserIds(
  tx: Tx,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, PersonName>> {
  if (userIds.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.person')
    .select(['id', 'user_id', 'given_name', 'family_name'])
    .where('user_id', 'in', userIds)
    .execute();
  return new Map(
    rows.flatMap((row) =>
      row.user_id === null
        ? []
        : [
            [
              row.user_id,
              { personId: row.id, givenName: row.given_name, familyName: row.family_name },
            ] as const,
          ],
    ),
  );
}

/** A person as another module names them in a list. */
export interface PersonLabel {
  /** Given and family names joined by a space. Null with neither, as for an erased record. */
  readonly name: string | null;
  /** False once the record is merged into another or erased. */
  readonly current: boolean;
}

/**
 * Names by person id, for the people this tenant has; an id it has no
 * person for is left out. For lists that name people another module links
 * to, such as the members of a board. The caller's route holds the
 * permission and writes any audit event.
 */
export async function peopleByIds(
  tx: Tx,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, PersonLabel>> {
  if (personIds.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.person as person')
    .innerJoin('party.party as party', 'party.id', 'person.id')
    .select(['person.id', 'person.given_name', 'person.family_name', 'party.status'])
    .where('person.id', 'in', [...new Set(personIds)])
    .execute();
  return new Map(
    rows.map((row) => [
      row.id,
      {
        name: [row.given_name, row.family_name].filter((part) => part).join(' ') || null,
        current: row.status !== 'merged' && row.status !== 'erased',
      },
    ]),
  );
}

/** The address and account each person's own record holds, where the tenant has the person. */
export async function personAccounts(
  tx: Tx,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, { readonly email: string | null; readonly userId: string | null }>> {
  if (personIds.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.person')
    .select(['id', 'email', 'user_id'])
    .where('id', 'in', [...new Set(personIds)])
    .execute();
  return new Map(rows.map((row) => [row.id, { email: row.email, userId: row.user_id }]));
}

/**
 * The address, in lower case, to look for in kept emails that somebody has no link to (ADR 0110).
 * Null where there is none, and where it is the team's: the account, or anybody's with the address,
 * holds a console role or held one until they left. A colleague's address is in every email they
 * sent or received at work, and those are about the grantees.
 */
export async function addressToFind(
  tx: Tx,
  { email, accountId }: { readonly email: string | null; readonly accountId: string | null },
): Promise<string | null> {
  if (email === null) return null;
  const address = email.toLowerCase();
  // Somebody who has left keeps their roles on a membership whose status is `removed`.
  const members = await tx
    .$extendTables<{
      'app.membership': { user_id: string; roles: string[] };
      'party.person': { user_id: string | null; email: string | null };
    }>()
    .selectFrom('app.membership as m')
    .select('m.roles')
    .where((eb) =>
      eb.or([
        ...(accountId === null ? [] : [eb('m.user_id', '=', accountId)]),
        eb(
          'm.user_id',
          'in',
          eb
            .selectFrom('party.person as p')
            .select('p.user_id')
            .where('p.user_id', 'is not', null)
            .where((q) => q(q.fn('lower', ['p.email']), '=', address)),
        ),
      ]),
    )
    .execute();
  const team = members.some(({ roles }) =>
    roles.some((role) => consoleRoleSchema.safeParse(role).success),
  );
  return team ? null : address;
}

/** addressToFind() for a person, by their address and account as they stand. */
export async function addressInEmails(tx: Tx, personId: string): Promise<string | null> {
  const found = (await personAccounts(tx, [personId])).get(personId);
  return found === undefined
    ? null
    : addressToFind(tx, { email: found.email, accountId: found.userId });
}

/** What an email to the person needs, or null where there is no such person or they have no address. */
export async function contactDetails(tx: Tx, personId: string): Promise<ContactDetails | null> {
  const row = await partyDb(tx)
    .selectFrom('party.person')
    .select(['given_name', 'email'])
    .where('id', '=', personId)
    .executeTakeFirst();
  return row === undefined || row.email === null
    ? null
    : { givenName: row.given_name, email: row.email };
}

export async function isCurrentContact(
  tx: Tx,
  personId: string,
  organisationId: string,
): Promise<boolean> {
  const row = await partyDb(tx)
    .selectFrom('party.relationship')
    .select('id')
    .where('type', '=', 'contact_for')
    .where('subject_id', '=', personId)
    .where('object_id', '=', organisationId)
    .where('ends_on', 'is', null)
    .executeTakeFirst();
  return row !== undefined;
}

/** The latest choice for each purpose and channel. */
export async function currentConsents(db: PartyDb, personId: string): Promise<Consent[]> {
  const rows = await db
    .selectFrom('party.consent')
    .select(['purpose', 'channel', 'state', 'privacy_notice_version', 'recorded_at'])
    .distinctOn(['purpose', 'channel'])
    .where('person_id', '=', personId)
    .orderBy('purpose')
    .orderBy('channel')
    .orderBy('recorded_at', 'desc')
    .execute();
  return rows.map((row) => ({
    purpose: row.purpose,
    channel: row.channel,
    state: row.state,
    privacyNoticeVersion: row.privacy_notice_version,
    recordedAt: row.recorded_at.toISOString(),
  }));
}

/**
 * Each email address that names exactly one person, matched without regard
 * to case, to that person's id; merged and erased people are left out. For
 * grants' history import (#215), which never creates a person.
 */
export async function peopleByEmail(
  tx: Tx,
  emails: readonly string[],
): Promise<ReadonlyMap<string, Id>> {
  const wanted = [...new Set(emails.map((email) => email.trim().toLowerCase()))];
  if (wanted.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.person as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select((eb) => ['o.id', eb.fn<string>('lower', ['o.email']).as('email')])
    .where((eb) => eb.fn('lower', ['o.email']), 'in', wanted)
    .where('p.status', 'not in', ['merged', 'erased'])
    .execute();
  const counts = new Map<string, number>();
  for (const { email } of rows) counts.set(email, (counts.get(email) ?? 0) + 1);
  return new Map(rows.filter(({ email }) => counts.get(email) === 1).map((r) => [r.email, r.id]));
}

/**
 * People by full name, matched as `nameKey` folds a name: each name, as it
 * was asked for in lower case, to everyone current who has it, so a caller
 * can tell one from many. For Fundraising's import, which never picks one of
 * two.
 */
export async function peopleByName(
  tx: Tx,
  names: readonly string[],
): Promise<ReadonlyMap<string, readonly Id[]>> {
  const wanted = namesWanted(names);
  if (wanted.size === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.person as o')
    .innerJoin('party.party as p', 'p.id', 'o.id')
    .select((eb) => [
      'o.id',
      nameKeyOf(eb, eb.fn<string>('concat_ws', [eb.val(' '), 'o.given_name', 'o.family_name'])).as(
        'name',
      ),
    ])
    .where(
      (eb) =>
        nameKeyOf(eb, eb.fn<string>('concat_ws', [eb.val(' '), 'o.given_name', 'o.family_name'])),
      'in',
      [...wanted.keys()],
    )
    .where('p.status', 'not in', ['merged', 'erased'])
    .orderBy('o.id')
    .execute();
  return namesFound(wanted, rows);
}

/** The first name each person has given, for the start of a letter. One with none is left out. */
export async function givenNames(
  tx: Tx,
  personIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (personIds.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.person')
    .select(['id', 'given_name'])
    .where('id', 'in', [...new Set(personIds)])
    .execute();
  return new Map(
    rows.flatMap(({ id, given_name: name }) =>
      name === null || name.trim() === '' ? [] : [[id, name.trim()] as const],
    ),
  );
}

/**
 * Each organisation's longest-standing current contact who is neither
 * merged nor erased, for grants' history import (#215) when a row names no
 * contact.
 */
export async function firstContacts(
  tx: Tx,
  organisationIds: readonly string[],
): Promise<ReadonlyMap<string, Id>> {
  const ids = [...new Set(organisationIds)];
  if (ids.length === 0) return new Map();
  const rows = await partyDb(tx)
    .selectFrom('party.relationship as r')
    .innerJoin('party.party as p', 'p.id', 'r.subject_id')
    .select(['r.object_id', 'r.subject_id'])
    .where('r.type', '=', 'contact_for')
    .where('r.ends_on', 'is', null)
    .where('r.object_id', 'in', ids)
    .where('p.status', 'not in', ['merged', 'erased'])
    .orderBy('r.created_at')
    .orderBy('r.subject_id')
    .execute();
  const found = new Map<string, Id>();
  for (const row of rows) if (!found.has(row.object_id)) found.set(row.object_id, row.subject_id);
  return found;
}
