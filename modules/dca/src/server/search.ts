// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities's part of the console's search across tools (ADR 0025): a
// project by its name or its reference.

import { nameLikeness, nameMatches } from '@pixel-scientists/db';
import {
  clipLabel,
  defineSearchProvider,
  searchableFields,
  type SearchFunction,
  type SearchHit,
} from '@pixel-scientists/domain/platform/search';

import { dcaDb, type Tx } from './context.ts';

const staff = ['staff'] as const;

export const projectSearch = defineSearchProvider({
  module: 'dca',
  kind: 'dca.project',
  permission: 'dca.records.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [
    { id: 'name', sensitivity: 'internal', audiences: staff },
    { id: 'reference', sensitivity: 'internal', audiences: staff },
  ],
  label: 'internal',
});

const find =
  (tx: Tx): SearchFunction<typeof projectSearch> =>
  async ({ term, audience, limit }) => {
    if (searchableFields(projectSearch, audience).length === 0) return [];
    const rows = await dcaDb(tx)
      .selectFrom('dca.project as r')
      .select(['r.id', 'r.name', 'r.reference', 'r.closed_at'])
      .where((eb) =>
        eb.or([
          nameMatches(eb.ref('r.name'), term),
          eb(eb.fn('lower', ['r.reference']), '=', term.toLowerCase()),
        ]),
      )
      .orderBy((eb) => nameLikeness(eb.ref('r.name'), term), 'desc')
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(limit)
      .execute();
    return rows.map((row): SearchHit<'dca.project'> => ({
      kind: 'dca.project',
      id: row.id,
      label: clipLabel(row.name),
      detail: row.closed_at === null ? row.reference : `${row.reference}, closed`,
      module: 'dca',
    }));
  };

export const dcaSearch = [{ provider: projectSearch, search: find }] as const;
