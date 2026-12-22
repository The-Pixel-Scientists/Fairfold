// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funding Map's contribution to the shared warehouse (ADR 0016, #365), read
// in the caller's transaction: the gaps staff noted, with the figures of the
// day. Open grants themselves are not sent, since each source publishes its
// own file under its own licence. A gap's title, reason, owner and notes are
// not read at all.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { atlasDb, isoOrNull, num, type Tx } from './context.ts';

export const atlasWarehouse: WarehouseContribution<'atlas', Tx> = {
  module: 'atlas',
  contractVersion: 1,
  tables: {
    async atlas_gap(tx) {
      const rows = await atlasDb(tx)
        .selectFrom('atlas.gap as g')
        .innerJoin('atlas.gap_stage as s', 's.id', 'g.stage_id')
        .leftJoin('atlas.theme as t', 't.id', 'g.theme_id')
        .select((eb) => [
          'g.id',
          'g.region_code as place',
          't.name as theme',
          's.name as stage',
          's.closes as closed',
          eb.cast<string | null>('g.review_on', 'text').as('review_on'),
          'g.currency',
          'g.grants_then',
          'g.amount_then_minor',
          'g.own_grants_then',
          'g.own_amount_then_minor',
          'g.created_at',
          'g.closed_at',
        ])
        .orderBy('g.created_at')
        .orderBy('g.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        amount_then_minor: num(row.amount_then_minor),
        own_amount_then_minor: num(row.own_amount_then_minor),
        created_at: row.created_at.toISOString(),
        closed_at: isoOrNull(row.closed_at),
      }));
    },
  },
};
