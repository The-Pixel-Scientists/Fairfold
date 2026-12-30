// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who an email is between, and what it is about (ADR 0062, ADR 0110): the
// people in the records with its addresses, the organisations they are
// contacts for, and the grants it names. The job that logs a copied email
// attaches all it finds; a member who drops one chooses from it. The job
// reads as app_mail_log and the API as app_api, each with its own rights.

import type { Transaction } from '@pixel-scientists/db';
import type { DB as AppTables } from '@pixel-scientists/db/generated/app';
import type { DB as GrantsTables } from '@pixel-scientists/db/generated/grants';
import type { DB as PartyTables } from '@pixel-scientists/db/generated/party';
import { shippedConsoleRoleSchema } from '@pixel-scientists/domain/platform/team';

import { plainLine } from './attachments.ts';
import { readMailboxes, type Mailbox, type ParsedMessage } from './mime.ts';

export const MAX_BODY = 200_000;
export const MAX_SUBJECT = 998;
const MAX_ADDRESSES = 200;
const MAX_ADDRESS = 320;
const MAX_LOOKED_UP = 500;
const MAX_GRANTS = 20;

type Tables = Pick<AppTables, 'app.membership'> &
  Pick<PartyTables, 'party.party' | 'party.person' | 'party.relationship'> &
  Pick<GrantsTables, 'grants.application' | 'grants.application_colleague' | 'grants.decision'>;

export type MatchingDb = ReturnType<typeof matchingDb>;
export const matchingDb = (tx: Transaction<unknown>) => tx.$extendTables<Tables>();

const SHIPPED_ROLES: readonly string[] = shippedConsoleRoleSchema.options;
const holdsConsoleRole = (roles: readonly string[]) =>
  roles.some((role) => SHIPPED_ROLES.includes(role) || role.startsWith('custom_'));

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** "From:", "To:" and "Cc:" lines a mail program writes above a message it forwards or quotes. */
const QUOTED_HEADER = /^[ \t>]*(from|to|cc)[ \t]*:[ \t]*(.+)$/gim;

/** Text the database keeps: no NUL, cut to `max` characters. */
export function storable(value: string, max: number): { text: string; cut: boolean } {
  const text = value.replaceAll('\u0000', '');
  if (text.length <= max) return { text, cut: false };
  // Cut to what could be kept before it is taken apart: a character is at most two units.
  const chars = Array.from(text.slice(0, max * 2 + 1));
  return chars.length <= max
    ? { text, cut: false }
    : { text: chars.slice(0, max).join(''), cut: true };
}

/** The mailboxes in "From:", "To:" and "Cc:" lines of the text, by the role their line names. */
export function quotedMailboxes(text: string): { from: Mailbox[]; others: Mailbox[] } {
  const from: Mailbox[] = [];
  const others: Mailbox[] = [];
  for (const match of text.slice(0, MAX_BODY).matchAll(QUOTED_HEADER)) {
    const [, field = '', value = ''] = match;
    // Outlook writes "From: Name <a@b>" and also "From: Name [mailto:a@b]".
    // The text has been read already, so only its encoded words are left to decode.
    const found = readMailboxes(value.replace(/\[mailto:([^\]\s]{1,320})\]/gi, '<$1>'), false);
    (field.toLowerCase() === 'from' ? from : others).push(...found);
  }
  return { from, others };
}

/** The membership of the team member who sent from `address`, or null. */
export async function memberFor(db: MatchingDb, address: string): Promise<string | null> {
  const rows = await db
    .selectFrom('party.person as p')
    .innerJoin('app.membership as m', 'm.user_id', 'p.user_id')
    .select(['m.id', 'm.roles'])
    .where((eb) => eb(eb.fn('lower', ['p.email']), '=', address))
    .where('m.status', '=', 'active')
    .execute();
  return rows.find((row) => holdsConsoleRole(row.roles))?.id ?? null;
}

/** The people who work for the funder or used to, by address and by record, so they are never matched as contacts. */
export interface Team {
  readonly addresses: ReadonlySet<string>;
  readonly people: ReadonlySet<string>;
}

/**
 * Everybody whose account holds a console role, or held one until they left. A colleague's address
 * is in old emails somebody files after they have gone, and those are about the grantees. Somebody
 * who has left and now speaks for an organisation, or works on an application, is matched as
 * anybody else is.
 */
export async function teamOf(db: MatchingDb): Promise<Team> {
  const rows = await db
    .selectFrom('party.person as p')
    .innerJoin('app.membership as m', 'm.user_id', 'p.user_id')
    .select(['p.id', 'p.email', 'm.roles', 'm.status'])
    .where('p.email', 'is not', null)
    .execute();
  const team = rows
    .filter(({ roles }) => holdsConsoleRole(roles))
    .map(({ id, email, status }) => ({
      id,
      address: email?.toLowerCase() ?? '',
      left: status === 'removed',
    }));
  const here = new Set(team.flatMap(({ address, left }) => (left ? [] : [address])));
  const gone = team.flatMap(({ address, left }) => (left && !here.has(address) ? [address] : []));
  const dealtWith = await contactsAndApplicants(db, gone);
  const since = new Set(dealtWith.map(({ address }) => address));
  const themselves = new Set(dealtWith.map(({ id }) => id));
  return {
    addresses: new Set([...here, ...gone.filter((address) => !since.has(address))]),
    people: new Set(team.map(({ id }) => id).filter((id) => !themselves.has(id))),
  };
}

const today = () => new Date().toISOString().slice(0, 10);

/** Those with one of these addresses who speak for an organisation today, or work on an application. */
async function contactsAndApplicants(db: MatchingDb, addresses: readonly string[]) {
  if (addresses.length === 0) return [];
  const rows = await db
    .selectFrom('party.person as p')
    .select(['p.id', 'p.email'])
    .where((eb) => eb(eb.fn('lower', ['p.email']), 'in', addresses))
    .where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom('party.relationship as r')
            .select('r.object_id')
            .whereRef('r.subject_id', '=', 'p.id')
            .where('r.type', '=', 'contact_for')
            .where((on) =>
              on.or([
                on('r.ends_on', 'is', null),
                on('r.ends_on', '>=', on.cast<Date>(on.val(today()), 'date')),
              ]),
            ),
        ),
        eb.exists(
          eb
            .selectFrom('grants.application as a')
            .select('a.id')
            .whereRef('a.applicant_person_id', '=', 'p.id'),
        ),
        eb.exists(
          eb
            .selectFrom('grants.application_colleague as c')
            .select('c.person_id')
            .whereRef('c.person_id', '=', 'p.id')
            .where('c.ending', 'is', null),
        ),
      ]),
    )
    .execute();
  return rows.map(({ id, email }) => ({ id, address: email?.toLowerCase() ?? '' }));
}

export type AddressRole = 'from' | 'to' | 'cc';

/** Each address the email names, lower case, with the first role it was named in, less the team's. */
export function addressesIn(
  parsed: ParsedMessage,
  options: {
    readonly outside: (mailbox: Mailbox) => boolean;
    /** Whom a member who passed the email on had it from, who count as its senders. */
    readonly passedOnFrom?: readonly Mailbox[];
  },
): Map<string, AddressRole> {
  const quoted = quotedMailboxes(parsed.text);
  const roles = new Map<string, AddressRole>();
  const add = (mailboxes: readonly Mailbox[], role: AddressRole) => {
    for (const mailbox of mailboxes.filter(options.outside)) {
      if (roles.size < MAX_LOOKED_UP && !roles.has(mailbox.address)) {
        roles.set(mailbox.address, role);
      }
    }
  };
  add(parsed.from === null ? [] : [parsed.from], 'from');
  add(options.passedOnFrom ?? [], 'from');
  add(parsed.to, 'to');
  add(parsed.cc, 'cc');
  add(parsed.forwarded, 'cc');
  add([...quoted.from, ...quoted.others], 'cc');
  return roles;
}

export interface PersonInEmail {
  readonly id: string;
  readonly address: string;
  readonly role: AddressRole;
}

/** The people in the records with one of these addresses, less the team. */
export async function peopleWith(
  db: MatchingDb,
  roles: ReadonlyMap<string, AddressRole>,
  team: Team,
): Promise<PersonInEmail[]> {
  if (roles.size === 0) return [];
  const rows = await db
    .selectFrom('party.person as p')
    .innerJoin('party.party as pp', 'pp.id', 'p.id')
    .select(['p.id', 'p.email'])
    .where((eb) => eb(eb.fn('lower', ['p.email']), 'in', [...roles.keys()]))
    .where('pp.status', 'in', ['active', 'archived'])
    .execute();
  return rows
    .map((row) => {
      const address = row.email?.toLowerCase() ?? '';
      return { id: row.id, address, role: roles.get(address) ?? ('cc' as const) };
    })
    .filter(({ id, address }) => !team.addresses.has(address) && !team.people.has(id));
}

/** The organisations these people are contacts for today. */
export async function organisationsOf(
  db: MatchingDb,
  personIds: readonly string[],
): Promise<string[]> {
  if (personIds.length === 0) return [];
  const rows = await db
    .selectFrom('party.relationship as r')
    .innerJoin('party.party as o', 'o.id', 'r.object_id')
    .select('r.object_id')
    .distinct()
    .where('r.type', '=', 'contact_for')
    .where('r.subject_id', 'in', personIds)
    .where((eb) =>
      eb.or([
        eb('r.ends_on', 'is', null),
        eb('r.ends_on', '>=', eb.cast<Date>(eb.val(today()), 'date')),
      ]),
    )
    .where('o.status', 'in', ['active', 'archived'])
    .execute();
  return rows.map((row) => row.object_id);
}

export type GrantMatch = 'link' | 'reference' | 'only_grant';

/** The grants the email names, or else the one awarded grant of those it is about. */
export async function grantsNamed(
  db: MatchingDb,
  parsed: Pick<ParsedMessage, 'subject' | 'text'>,
  partyIds: readonly string[],
): Promise<Map<string, GrantMatch>> {
  // The database takes no NUL, even in what it only searches.
  const { text } = storable(`${parsed.subject}\n${parsed.text}`, MAX_BODY);
  const found = new Map<string, GrantMatch>();
  const ids = [...new Set([...text.matchAll(UUID)].map(([id]) => id.toLowerCase()))];
  if (ids.length > 0) {
    const linked = await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', 'in', ids.slice(0, 100))
      .execute();
    for (const { id } of linked) found.set(id, 'link');
  }
  const referenced = await db
    .selectFrom('grants.application')
    .select('id')
    .where('external_reference', 'is not', null)
    .where((eb) => eb(eb.fn('char_length', ['external_reference']), '>=', 4))
    .where((eb) => eb(eb.fn('strpos', [eb.val(text), eb.ref('external_reference')]), '>', 0))
    .limit(20)
    .execute();
  for (const { id } of referenced) if (!found.has(id)) found.set(id, 'reference');
  if (found.size === 0 && partyIds.length > 0) {
    const awarded = await db
      .selectFrom('grants.application as a')
      .innerJoin('grants.decision as d', 'd.application_id', 'a.id')
      .select('a.id')
      .distinct()
      .where('d.outcome', '=', 'accepted')
      .where('d.released_at', 'is not', null)
      .where((eb) =>
        eb.or([
          eb('a.organisation_id', 'in', partyIds),
          eb.and([
            eb('a.organisation_id', 'is', null),
            eb('a.applicant_person_id', 'in', partyIds),
          ]),
        ]),
      )
      .limit(2)
      .execute();
    if (awarded.length === 1 && awarded[0] !== undefined) found.set(awarded[0].id, 'only_grant');
  }
  return new Map([...found].slice(0, MAX_GRANTS));
}

/** What crm.logged_email keeps of an email, in the shape its checks take. */
export function loggedColumns(parsed: ParsedMessage, sender: Mailbox, undated: Date) {
  const body = storable(parsed.text, MAX_BODY);
  const messageId = parsed.messageId === null ? null : plainLine(parsed.messageId, MAX_SUBJECT);
  const listed = (mailboxes: readonly Mailbox[]) =>
    mailboxes
      .map((mailbox) => plainLine(mailbox.address, MAX_ADDRESS))
      .filter((address) => address !== '')
      .slice(0, MAX_ADDRESSES);
  return {
    message_id: messageId === '' ? null : messageId,
    subject: plainLine(parsed.subject, MAX_SUBJECT),
    sent_at: parsed.date ?? undated,
    from_name: sender.name === null ? null : plainLine(sender.name, 200) || null,
    from_address: plainLine(sender.address, MAX_ADDRESS),
    to_addresses: listed(parsed.to),
    cc_addresses: listed(parsed.cc),
    body: body.text,
    body_cut: body.cut,
  };
}
