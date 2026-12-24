// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Volunteers' part of the console's search across tools (ADR 0025): a role by
// its title. A volunteer is a person on the shared record, found there.

import { nameLikeness, nameMatches } from '@pixel-scientists/db';
import {
  clipLabel,
  defineSearchProvider,
  searchableFields,
  type SearchFunction,
  type SearchHit,
} from '@pixel-scientists/domain/platform/search';

import { volunteersDb, type Tx } from './context.ts';

const staff = ['staff'] as const;

export const volunteerRoleSearch = defineSearchProvider({
  module: 'volunteers',
  kind: 'volunteers.role',
  permission: 'volunteers.records.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [{ id: 'title', sensitivity: 'internal', audiences: staff }],
  label: 'internal',
});

const find =
  (tx: Tx): SearchFunction<typeof volunteerRoleSearch> =>
  async ({ term, audience, limit }) => {
    if (searchableFields(volunteerRoleSearch, audience).length === 0) return [];
    const rows = await volunteersDb(tx)
      .selectFrom('volunteers.role as r')
      .select(['r.id', 'r.title'])
      .where((eb) => nameMatches(eb.ref('r.title'), term))
      .orderBy((eb) => nameLikeness(eb.ref('r.title'), term), 'desc')
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(limit)
      .execute();
    return rows.map((row): SearchHit<'volunteers.role'> => ({
      kind: 'volunteers.role',
      id: row.id,
      label: clipLabel(row.title),
      module: 'volunteers',
    }));
  };

export const volunteersSearch = [{ provider: volunteerRoleSearch, search: find }] as const;
