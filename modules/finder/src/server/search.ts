// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bid Manager's part of the console's search across tools (ADR 0025): a bid by
// its name, with the stage it is at, and a funder by theirs.

import { nameLikeness, nameMatches } from '@pixel-scientists/db';
import {
  clipLabel,
  defineSearchProvider,
  searchableFields,
  type SearchFunction,
  type SearchHit,
} from '@pixel-scientists/domain/platform/search';

import { finderDb, type Tx } from './context.ts';

const staff = ['staff'] as const;

export const bidSearch = defineSearchProvider({
  module: 'finder',
  kind: 'finder.bid',
  permission: 'finder.bids.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [{ id: 'title', sensitivity: 'internal', audiences: staff }],
  label: 'internal',
});

export const funderSearch = defineSearchProvider({
  module: 'finder',
  kind: 'finder.funder',
  permission: 'finder.bids.read',
  scopes: ['tenant'],
  audiences: staff,
  fields: [{ id: 'name', sensitivity: 'internal', audiences: staff }],
  label: 'internal',
});

const bids =
  (tx: Tx): SearchFunction<typeof bidSearch> =>
  async ({ term, audience, limit }) => {
    if (searchableFields(bidSearch, audience).length === 0) return [];
    const rows = await finderDb(tx)
      .selectFrom('finder.bid as b')
      .innerJoin('finder.stage as s', 's.id', 'b.stage_id')
      .innerJoin('finder.funder as f', 'f.id', 'b.funder_id')
      .select(['b.id', 'b.title', 's.name as stage', 'f.name as funder'])
      .where((eb) => nameMatches(eb.ref('b.title'), term))
      .orderBy((eb) => nameLikeness(eb.ref('b.title'), term), 'desc')
      .orderBy('b.created_at', 'desc')
      .orderBy('b.id')
      .limit(limit)
      .execute();
    return rows.map(({ id, title, stage, funder }): SearchHit<'finder.bid'> => ({
      kind: 'finder.bid',
      id,
      label: clipLabel(`${title}, ${funder}`),
      detail: clipLabel(stage, 100),
      module: 'finder',
    }));
  };

const funders =
  (tx: Tx): SearchFunction<typeof funderSearch> =>
  async ({ term, audience, limit }) => {
    if (searchableFields(funderSearch, audience).length === 0) return [];
    const rows = await finderDb(tx)
      .selectFrom('finder.funder as f')
      .select(['f.id', 'f.name', 'f.archived_at'])
      .where((eb) => nameMatches(eb.ref('f.name'), term))
      .orderBy((eb) => nameLikeness(eb.ref('f.name'), term), 'desc')
      .orderBy('f.name')
      .orderBy('f.id')
      .limit(limit)
      .execute();
    return rows.map(({ id, name, archived_at }): SearchHit<'finder.funder'> => ({
      kind: 'finder.funder',
      id,
      label: clipLabel(name),
      ...(archived_at === null ? {} : { detail: 'Archived' }),
      module: 'finder',
    }));
  };

export const finderSearch = [
  { provider: bidSearch, search: bids },
  { provider: funderSearch, search: funders },
] as const;
