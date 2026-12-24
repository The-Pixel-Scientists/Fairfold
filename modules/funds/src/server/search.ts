// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fund Accounting's part of the console's search across tools (ADR 0025): a
// fund by its name.

import { nameLikeness, nameMatches } from '@pixel-scientists/db';
import {
  clipLabel,
  defineSearchProvider,
  searchableFields,
  type SearchFunction,
  type SearchHit,
} from '@pixel-scientists/domain/platform/search';

import { fundsDb, type Tx } from './context.ts';

const staff = ['staff'] as const;

export const fundSearch = defineSearchProvider({
  module: 'funds',
  kind: 'funds.fund',
  permission: 'funds.records.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [{ id: 'name', sensitivity: 'internal', audiences: staff }],
  label: 'internal',
});

const find =
  (tx: Tx): SearchFunction<typeof fundSearch> =>
  async ({ term, audience, limit }) => {
    if (searchableFields(fundSearch, audience).length === 0) return [];
    const rows = await fundsDb(tx)
      .selectFrom('funds.fund as r')
      .select(['r.id', 'r.name', 'r.closed_at'])
      .where((eb) => nameMatches(eb.ref('r.name'), term))
      .orderBy((eb) => nameLikeness(eb.ref('r.name'), term), 'desc')
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(limit)
      .execute();
    return rows.map((row): SearchHit<'funds.fund'> => ({
      kind: 'funds.fund',
      id: row.id,
      label: clipLabel(row.name),
      ...(row.closed_at === null ? {} : { detail: 'Closed' }),
      module: 'funds',
    }));
  };

export const fundsSearch = [{ provider: fundSearch, search: find }] as const;
