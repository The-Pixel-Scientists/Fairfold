// SPDX-License-Identifier: AGPL-3.0-or-later
//
// CRM's contribution to the shared warehouse (ADR 0016, #370): its lists and
// their members, each timeline item, relationships and merges, read in the
// caller's transaction. An organisation goes by its id. A person is counted
// and never identified: their row says `person` and the id is left out here,
// before anything is written. Summaries, emails, list names, imports and
// external ids stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';
import { organisationIds } from '@pixel-scientists/party/server';

import type { Tx } from './context.ts';

/** The columns this contribution reads; crmDb() leaves some of them out. */
type Tables = {
  'crm.list': { id: string; archived_at: Date | null; created_at: Date };
  'crm.list_member': { id: string; list_id: string; party_id: string; created_at: Date };
  'crm.interaction': {
    id: string;
    party_id: string;
    kind: string;
    source_module: string;
    occurred_at: Date;
  };
  'crm.relationship': {
    id: string;
    kind: string;
    custom_kind_id: string | null;
    from_kind: string;
    from_party_id: string;
    to_kind: string;
    to_party_id: string;
    starts_on: string | null;
    ends_on: string | null;
  };
  'crm.relationship_kind': { id: string; label: string };
  'crm.merge_record': { id: string; kind: string; action: string; merged_at: Date };
};

const db = (tx: Tx) => tx.$extendTables<Tables>();

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

/** The id of an organisation, and nothing for a person. */
const organisationOnly = (kind: string, id: string): string | null =>
  kind === 'organisation' ? id : null;

/** What a party is, and its id if it is an organisation. */
const partyOf = (organisations: ReadonlySet<string>, id: string) => {
  const kind = organisations.has(id) ? 'organisation' : 'person';
  return { party_kind: kind, organisation_id: organisationOnly(kind, id) };
};

export const crmWarehouse: WarehouseContribution<'crm', Tx> = {
  module: 'crm',
  alsoReads: ['party'],
  contractVersion: 1,
  tables: {
    async crm_list(tx) {
      const rows = await db(tx)
        .selectFrom('crm.list')
        .select(['id', 'archived_at', 'created_at'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        archived_at: iso(row.archived_at),
        created_at: row.created_at.toISOString(),
      }));
    },
    async crm_list_member(tx) {
      const organisations = await organisationIds(tx);
      const rows = await db(tx)
        .selectFrom('crm.list_member as m')
        .select(['m.id', 'm.list_id', 'm.party_id', 'm.created_at'])
        .orderBy('m.created_at')
        .orderBy('m.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        list_id: row.list_id,
        ...partyOf(organisations, row.party_id),
        added_at: row.created_at.toISOString(),
      }));
    },
    async crm_interaction(tx) {
      const organisations = await organisationIds(tx);
      const rows = await db(tx)
        .selectFrom('crm.interaction as i')
        .select(['i.id', 'i.party_id', 'i.kind', 'i.source_module', 'i.occurred_at'])
        .orderBy('i.occurred_at')
        .orderBy('i.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        ...partyOf(organisations, row.party_id),
        kind: row.kind,
        recorded_in: row.source_module,
        occurred_at: row.occurred_at.toISOString(),
      }));
    },
    async crm_relationship(tx) {
      const rows = await db(tx)
        .selectFrom('crm.relationship as r')
        .leftJoin('crm.relationship_kind as k', 'k.id', 'r.custom_kind_id')
        .select((eb) => [
          'r.id',
          'r.kind',
          'k.label as kind_label',
          'r.from_kind',
          'r.from_party_id',
          'r.to_kind',
          'r.to_party_id',
          eb.cast<string | null>('r.starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('r.ends_on', 'text').as('ends_on'),
        ])
        .orderBy('r.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        kind_label: row.kind_label,
        from_kind: row.from_kind,
        from_organisation_id: organisationOnly(row.from_kind, row.from_party_id),
        to_kind: row.to_kind,
        to_organisation_id: organisationOnly(row.to_kind, row.to_party_id),
        starts_on: row.starts_on,
        ends_on: row.ends_on,
      }));
    },
    async crm_merge(tx) {
      const rows = await db(tx)
        .selectFrom('crm.merge_record')
        .select(['id', 'kind', 'action', 'merged_at'])
        .orderBy('merged_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        party_kind: row.kind,
        action: row.action,
        merged_at: row.merged_at.toISOString(),
      }));
    },
  },
};
