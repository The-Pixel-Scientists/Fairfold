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

import type { Permission } from '@pixel-scientists/domain/platform';

import {
  consentHistoryEntrySchema,
  consentHistoryTerms,
  partyNameSchema,
  type PartyConsentHistory,
  type PartyName,
  type PartyNames,
} from '../contracts/index.ts';
import { NOT_GONE } from './duplicates.ts';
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
      return rows.map((row) =>
        consentHistoryEntrySchema.parse({
          purpose: row.purpose,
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
