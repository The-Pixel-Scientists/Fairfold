// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A list or a segment as an audience, for a module that sends to one (ADR
// 0033): the lists and segments there are to choose from, and the parties
// in one. This only reads, in the caller's tenant transaction, and answers
// party ids with their kinds: no consent, channel or contact value. It
// decides nothing about who is contacted: the sender asks party about each
// person at the moment of sending. An archived list or segment is no
// audience, and reads as a missing one does.

import type { PartyKind } from '@pixel-scientists/party/contracts';

import { crmDb, type Tx } from './context.ts';
import type { PartyReads } from './parties.ts';
import { matchingParties, storedFilters } from './segments.ts';

/** Party ids asked of party in one go. */
const BATCH = 500;

/** Parties an audience may hold: not merged away, and not erased. */
const REACHABLE = ['active', 'archived'] as const;

export interface AudienceSource {
  readonly kind: 'list' | 'segment';
  readonly id: string;
}

export interface AudienceMember {
  readonly id: string;
  readonly kind: PartyKind;
}

export function crmAudiences(parties: PartyReads) {
  /** The open lists and segments, each by name. */
  async function options(tx: Tx) {
    const db = crmDb(tx);
    const open = (table: 'crm.list' | 'crm.segment') =>
      db
        .selectFrom(table)
        .select(['id', 'name'])
        .where('archived_at', 'is', null)
        .orderBy('name')
        .orderBy('id')
        .execute();
    return { lists: await open('crm.list'), segments: await open('crm.segment') };
  }

  /**
   * The parties on the list or in the segment, in id order, until at least
   * `enough` are found: it may answer more. Null when the list or segment
   * is missing or archived.
   */
  async function members(
    tx: Tx,
    source: AudienceSource,
    enough: number,
  ): Promise<readonly AudienceMember[] | null> {
    const db = crmDb(tx);
    if (source.kind === 'segment') {
      const segment = await db
        .selectFrom('crm.segment')
        .select('definition')
        .where('id', '=', source.id)
        .where('archived_at', 'is', null)
        .executeTakeFirst();
      if (segment === undefined) return null;
      const filters = storedFilters(segment.definition);
      return matchingParties(tx, parties, filters, enough, undefined, REACHABLE);
    }
    const list = await db
      .selectFrom('crm.list')
      .select('id')
      .where('id', '=', source.id)
      .where('archived_at', 'is', null)
      .executeTakeFirst();
    if (list === undefined) return null;
    const rows = await db
      .selectFrom('crm.list_member')
      .select('party_id')
      .where('list_id', '=', source.id)
      .orderBy('party_id')
      .limit(enough)
      .execute();
    const found: AudienceMember[] = [];
    for (let start = 0; start < rows.length; start += BATCH) {
      const ids = rows.slice(start, start + BATCH).map((row) => row.party_id);
      const kinds = new Map((await parties.facts(tx, ids)).map((party) => [party.id, party.kind]));
      for (const id of ids) {
        const kind = kinds.get(id);
        if (kind !== undefined) found.push({ id, kind });
      }
    }
    return found;
  }

  return { options, members };
}

export type CrmAudiences = ReturnType<typeof crmAudiences>;
