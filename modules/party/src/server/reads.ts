// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Party's reads for privacy and assure (ADR 0016, ADR 0017), over party's own
// tables in the caller's tenant transaction, so row-level security keeps
// every answer in the tenant. Nothing here writes, and neither read writes an
// audit event: the caller's handler writes its own.
//
// A consent history is a member's read, so it checks the permission it stands
// under against the session's set again. Names are the worker's read, and the
// request that queued the job held its permission; they read the columns the
// worker may read and return a name only to the caller, never to a payload,
// log line, audit value or error.

import type { DB as PartyDB } from '@pixel-scientists/db/generated/party';
import { consentPurposeLabel, type Permission } from '@pixel-scientists/domain/platform';

import {
  consentHistoryEntrySchema,
  consentHistoryTerms,
  partyNameSchema,
  type PartyConsentHistory,
  type PartyName,
  type PartyNames,
} from '../contracts/index.ts';
import { NOT_GONE } from './duplicates.ts';
import { consentPurposesIn } from './purposes.ts';
import { partyDb, type Tx } from './tables.ts';

/** What a member's read runs in: the request's transaction and the session's permissions. */
export interface ReadContext {
  readonly tx: Tx;
  readonly membership: { readonly permissions: ReadonlySet<Permission> };
}

/** The platform's own refusal for a member without the permission. */
export interface ReadDependencies {
  readonly forbidden: () => Error;
}

/** A person's given and family names joined by a space; null when they have neither. */
function personName(given: string | null, family: string | null): string | null {
  const name = [given, family].filter((part) => part !== null && part !== '').join(' ');
  return name === '' ? null : name;
}

export function partyConsentHistory({
  forbidden,
}: ReadDependencies): PartyConsentHistory<ReadContext> {
  return {
    async consentHistory({ tx, membership }, personId) {
      if (!membership.permissions.has(consentHistoryTerms.permission)) throw forbidden();
      const db = partyDb(tx);
      const person = await db
        .selectFrom('party.person')
        .select('id')
        .where('id', '=', personId)
        .executeTakeFirst();
      if (person === undefined) return null;
      const rows = await db
        .selectFrom('party.consent')
        .select(['purpose', 'channel', 'state', 'privacy_notice_version', 'recorded_at'])
        .where('person_id', '=', personId)
        .orderBy('recorded_at')
        .orderBy('id')
        .execute();
      const purposes = await consentPurposesIn(tx);
      return rows.map((row) =>
        consentHistoryEntrySchema.parse({
          purpose: row.purpose,
          purposeLabel: consentPurposeLabel(purposes, row.purpose),
          channel: row.channel,
          state: row.state,
          privacyNoticeVersion: row.privacy_notice_version,
          recordedAt: row.recorded_at.toISOString(),
        }),
      );
    },
  };
}

export const partyNames: PartyNames<Tx> = {
  async names(tx, partyId) {
    const db = partyDb(tx);
    const party = await db
      .selectFrom('party.party')
      .select('kind')
      .where('id', '=', partyId)
      .where('status', 'not in', NOT_GONE)
      .executeTakeFirst();
    if (party === undefined) return null;

    const found: PartyName[] = [];
    const add = (id: string, kind: PartyName['kind'], name: string | null) => {
      if (name !== null) found.push(partyNameSchema.parse({ partyId: id, kind, name }));
    };
    if (party.kind === 'person') {
      const person = await db
        .selectFrom('party.person')
        .select(['given_name', 'family_name'])
        .where('id', '=', partyId)
        .executeTakeFirstOrThrow();
      add(partyId, 'person', personName(person.given_name, person.family_name));
      return found;
    }

    const organisation = await db
      .selectFrom('party.organisation')
      .select('name')
      .where('id', '=', partyId)
      .executeTakeFirstOrThrow();
    add(partyId, 'organisation', organisation.name);
    const contacts = await db
      .selectFrom('party.relationship as r')
      .innerJoin('party.person as c', 'c.id', 'r.subject_id')
      .innerJoin('party.party as p', 'p.id', 'c.id')
      .select(['c.id', 'c.given_name', 'c.family_name'])
      .where('r.object_id', '=', partyId)
      .where('r.type', '=', 'contact_for')
      .where('r.ends_on', 'is', null)
      .where('p.status', 'not in', NOT_GONE)
      .orderBy('c.id')
      .execute();
    for (const contact of contacts) {
      add(contact.id, 'person', personName(contact.given_name, contact.family_name));
    }
    return found;
  },
};

const CONSENT_CHANNELS = ['email', 'sms', 'phone', 'post'] as const;

/**
 * Counts of consent for privacy's overview (#191): no person leaves here.
 * `recorded` counts choices made in a span; `holding` counts the people whose
 * latest choice on a channel before an instant is given, on any channel and
 * on each.
 */
export const partyConsentCounts = {
  async recorded(tx: Tx, from: Date, to: Date) {
    const rows = await partyDb(tx)
      .selectFrom('party.consent')
      .select((eb) => ['state', eb.fn.countAll<string>().as('count')])
      .where('recorded_at', '>=', from)
      .where('recorded_at', '<', to)
      .groupBy('state')
      .execute();
    const of = (state: string) => Number(rows.find((row) => row.state === state)?.count ?? 0);
    return { given: of('given'), withdrawn: of('withdrawn') };
  },

  async holding(tx: Tx, at: Date) {
    const db = partyDb(tx);
    const latest = db
      .selectFrom('party.consent')
      .select(['person_id', 'channel', 'state'])
      .distinctOn(['person_id', 'purpose', 'channel'])
      .where('recorded_at', '<', at)
      .orderBy('person_id')
      .orderBy('purpose')
      .orderBy('channel')
      .orderBy('recorded_at', 'desc')
      .orderBy('id', 'desc')
      .as('latest');
    const rows = await db
      .selectFrom(latest)
      .select((eb) => [
        'latest.channel',
        eb.fn.count<string>('latest.person_id').distinct().as('people'),
      ])
      .where('latest.state', '=', 'given')
      .groupBy('latest.channel')
      .execute();
    const any = await db
      .selectFrom(latest)
      .select((eb) => eb.fn.count<string>('latest.person_id').distinct().as('people'))
      .where('latest.state', '=', 'given')
      .executeTakeFirstOrThrow();
    const channels = Object.fromEntries(
      CONSENT_CHANNELS.map((channel) => [
        channel,
        Number(rows.find((row) => row.channel === channel)?.people ?? 0),
      ]),
    ) as Record<(typeof CONSENT_CHANNELS)[number], number>;
    return { any: Number(any.people), channels };
  },
};

const DAY_MS = 86_400_000;

/**
 * What people did after a mailing was sent to them (#189), counted for the
 * engage module: no person leaves here. Each send is a person and the time
 * the email went. A person counts as unsubscribed when an unsubscribe from
 * the purpose by email was recorded within `unsubscribeDays` of their send,
 * and as bounced when a bounce of their email address was recorded within
 * `bounceDays`.
 */
export async function partyMailingReactions(
  tx: Tx,
  input: {
    readonly purpose: string;
    readonly sends: readonly { readonly personId: string; readonly at: Date }[];
    readonly unsubscribeDays: number;
    readonly bounceDays: number;
  },
): Promise<{ unsubscribed: number; bounced: number }> {
  if (input.sends.length === 0) return { unsubscribed: 0, bounced: 0 };
  const sentAt = new Map(input.sends.map(({ personId, at }) => [personId, at.getTime()]));
  const earliest = Math.min(...sentAt.values());
  const rows = await tx
    .$extendTables<Pick<PartyDB, 'party.suppression'>>()
    .selectFrom('party.suppression')
    .select(['person_id', 'reason', 'purpose', 'recorded_at'])
    .where('channel', '=', 'email')
    .where('person_id', 'in', [...sentAt.keys()])
    .where('recorded_at', '>=', new Date(earliest))
    .where((eb) =>
      eb.or([
        eb.and([eb('reason', '=', 'unsubscribed'), eb('purpose', '=', input.purpose)]),
        eb('reason', '=', 'bounced'),
      ]),
    )
    .execute();
  const unsubscribed = new Set<string>();
  const bounced = new Set<string>();
  for (const row of rows) {
    const at = sentAt.get(row.person_id);
    if (at === undefined) continue;
    const after = new Date(row.recorded_at).getTime() - at;
    if (after < 0) continue;
    if (row.reason === 'unsubscribed' && after <= input.unsubscribeDays * DAY_MS) {
      unsubscribed.add(row.person_id);
    }
    if (row.reason === 'bounced' && after <= input.bounceDays * DAY_MS) bounced.add(row.person_id);
  }
  return { unsubscribed: unsubscribed.size, bounced: bounced.size };
}
