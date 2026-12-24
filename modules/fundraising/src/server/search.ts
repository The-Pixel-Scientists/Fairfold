// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's part of the console's search across tools (ADR 0025): a
// campaign by its name.

import { nameLikeness, nameMatches } from '@pixel-scientists/db';
import {
  clipLabel,
  defineSearchProvider,
  searchableFields,
  type SearchFunction,
  type SearchHit,
} from '@pixel-scientists/domain/platform/search';

import { fundraisingDb, type Tx } from './context.ts';

const staff = ['staff'] as const;

export const campaignSearch = defineSearchProvider({
  module: 'fundraising',
  kind: 'fundraising.campaign',
  permission: 'fundraising.records.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [{ id: 'name', sensitivity: 'internal', audiences: staff }],
  label: 'internal',
});

const find =
  (tx: Tx): SearchFunction<typeof campaignSearch> =>
  async ({ term, audience, limit }) => {
    if (searchableFields(campaignSearch, audience).length === 0) return [];
    const rows = await fundraisingDb(tx)
      .selectFrom('fundraising.campaign as r')
      .select(['r.id', 'r.name', 'r.closed_at'])
      .where((eb) => nameMatches(eb.ref('r.name'), term))
      .orderBy((eb) => nameLikeness(eb.ref('r.name'), term), 'desc')
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(limit)
      .execute();
    return rows.map((row): SearchHit<'fundraising.campaign'> => ({
      kind: 'fundraising.campaign',
      id: row.id,
      label: clipLabel(row.name),
      ...(row.closed_at === null ? {} : { detail: 'Closed' }),
      module: 'fundraising',
    }));
  };

export const fundraisingSearch = [{ provider: campaignSearch, search: find }] as const;
