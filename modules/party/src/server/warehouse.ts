// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party module's contribution to the shared warehouse (ADR 0016): every
// organisation with its verified identifiers as columns (#214), every
// identifier, the funder's own fields on organisations (every type, bar
// those marked personal) and every person, read in the caller's
// transaction. A person
// has no name or contact detail here, and the platform's classification
// filter drops any column whose source is not public or internal.

import { figuresOn } from '@pixel-scientists/db';
import { currencyOf, readCustomFields } from '@pixel-scientists/domain/platform';
import {
  identifierColumnSchemes,
  ownFieldRows,
  warehouseOwnFields,
  type WarehouseContribution,
} from '@pixel-scientists/domain/warehouse';

import { identifierSchemeIds } from '../contracts/index.ts';
import type { Tx } from './tables.ts';

/** The columns the warehouse reads (migration 0005). */
type WarehouseSources = {
  'party.party': { id: string; kind: string; status: string };
  'party.organisation': {
    id: string;
    name: string;
    legal_form: string;
    website: string | null;
    created_at: Date;
    custom: unknown;
  };
  'party.organisation_identifier': {
    id: string;
    organisation_id: string;
    scheme: string;
    identifier: string;
    verified_at: Date | null;
  };
  'party.person': { id: string; created_at: Date };
  'app.tenant': { id: string; custom_fields: unknown; base_currency: string };
};

/** Earlier in the list is preferred, as org-id.guide's scheme order in the contracts. */
const schemeRank = (scheme: string): number =>
  identifierSchemeIds.findIndex((candidate) => candidate === scheme);

/** The organisations among `ids` a figure can be about: any but one erased, or merged into another. */
export async function organisationsForFigures(
  tx: Tx,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx
    .$extendTables<WarehouseSources>()
    .selectFrom('party.party')
    .select('id')
    .where('kind', '=', 'organisation')
    .where('status', 'in', ['active', 'archived'])
    .where('id', 'in', ids)
    .execute();
  return new Set(rows.map(({ id }) => id));
}

export const partyWarehouse: WarehouseContribution<'party', Tx> = {
  module: 'party',
  tables: {
    async organisation(tx) {
      const db = tx.$extendTables<WarehouseSources>();
      const organisations = await db
        .selectFrom('party.organisation as o')
        .innerJoin('party.party as p', 'p.id', 'o.id')
        .select(['o.id', 'p.status', 'o.name', 'o.legal_form', 'o.website', 'o.created_at'])
        .orderBy('o.created_at')
        .orderBy('o.id')
        .execute();
      const identifiers = await db
        .selectFrom('party.organisation_identifier')
        .select(['organisation_id', 'scheme', 'identifier', 'verified_at'])
        .execute();
      const first = new Map<string, (typeof identifiers)[number]>();
      const verified = new Map<string, Map<string, string>>();
      for (const item of identifiers) {
        const held = first.get(item.organisation_id);
        if (held === undefined || schemeRank(item.scheme) < schemeRank(held.scheme)) {
          first.set(item.organisation_id, item);
        }
        if (item.verified_at !== null) {
          const schemes = verified.get(item.organisation_id) ?? new Map<string, string>();
          schemes.set(item.scheme, item.identifier);
          verified.set(item.organisation_id, schemes);
        }
      }
      return organisations.map((row) => {
        const item = first.get(row.id);
        const schemes = verified.get(row.id);
        const column = (scheme: string): string | null => schemes?.get(scheme) ?? null;
        return {
          id: row.id,
          status: row.status,
          name: row.name,
          legal_form: row.legal_form,
          website: row.website,
          org_id: item === undefined ? null : `${item.scheme}-${item.identifier}`,
          org_id_verified: item === undefined ? null : item.verified_at !== null,
          created_at: row.created_at.toISOString(),
          identifier_gb_chc: column(identifierColumnSchemes.identifier_gb_chc),
          identifier_gb_sc: column(identifierColumnSchemes.identifier_gb_sc),
          identifier_gb_nic: column(identifierColumnSchemes.identifier_gb_nic),
          identifier_gb_coh: column(identifierColumnSchemes.identifier_gb_coh),
          identifier_gb_mpr: column(identifierColumnSchemes.identifier_gb_mpr),
          identifier_xi_ror: column(identifierColumnSchemes.identifier_xi_ror),
        };
      });
    },
    async organisation_identifier(tx) {
      const rows = await tx
        .$extendTables<WarehouseSources>()
        .selectFrom('party.organisation_identifier')
        .select(['id', 'organisation_id', 'scheme', 'identifier', 'verified_at'])
        .orderBy('organisation_id')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        organisation_id: row.organisation_id,
        scheme: row.scheme,
        identifier: row.identifier,
        verified: row.verified_at !== null,
        verified_at: row.verified_at?.toISOString() ?? null,
      }));
    },
    /**
     * The funder's own fields on each organisation, of every type but those
     * marked personal (#180), then the figures its own warehouse sent back
     * (ADR 0130), so a report can count by either.
     */
    async organisation_field(tx) {
      const db = tx.$extendTables<WarehouseSources>();
      const tenant = await db
        .selectFrom('app.tenant')
        .select(['custom_fields', 'base_currency'])
        .executeTakeFirst();
      const fields = warehouseOwnFields(readCustomFields(tenant?.custom_fields), 'organisation');
      const currency = currencyOf(tenant?.base_currency ?? 'GBP');
      const figures = await figuresOn(tx, 'organisation');
      if (fields.length === 0 && figures.values.size === 0) return [];
      const organisations = await db
        .selectFrom('party.organisation')
        .select(['id', 'custom'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return organisations.flatMap(({ id, custom }) =>
        [
          ...ownFieldRows(id, fields, custom, currency),
          ...ownFieldRows(id, figures.fields, figures.values.get(id) ?? {}, currency),
        ].map((row) => ({ ...row, organisation_id: id })),
      );
    },
    async person(tx) {
      const people = await tx
        .$extendTables<WarehouseSources>()
        .selectFrom('party.person as n')
        .innerJoin('party.party as p', 'p.id', 'n.id')
        .select(['n.id', 'p.status', 'n.created_at'])
        .orderBy('n.created_at')
        .orderBy('n.id')
        .execute();
      return people.map((row) => ({
        id: row.id,
        status: row.status,
        created_at: row.created_at.toISOString(),
      }));
    },
  },
};
