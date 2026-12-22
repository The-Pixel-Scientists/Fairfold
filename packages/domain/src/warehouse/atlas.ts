// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funding Map's own warehouse table (ADR 0016, #365): the gaps staff noted,
// each with the figures of the day, so Reporting can say how many are open,
// how long one takes and where they are. Open grants are left out: each
// source publishes its own file under its own licence.
//
// Only ids, codes, counts, dates, figures and the tenant's own words for a
// theme or a stage go, each internal in the classification map. What a gap
// is called, why it matters, who looks after it and its notes stay behind.

import { column, nullable, type WarehouseTable } from './model.ts';

export const atlasTables = {
  atlas_gap: {
    module: 'atlas',
    rows: 'Every gap noted on the map, with the figures of the day, without its title, reason or notes.',
    key: 'id',
    columns: {
      id: column('uuid', 'atlas.gap.id'),
      // The region or nation's ONS code, UK for all of it, XX for overseas; null for a gap about a cause anywhere.
      place: nullable('text', 'atlas.gap.region_code'),
      theme: nullable('text', 'atlas.theme.name'),
      stage: column('text', 'atlas.gap_stage.name'),
      // Whether its stage is one that finishes a gap.
      closed: column('boolean', 'atlas.gap_stage.closes'),
      review_on: nullable('date', 'atlas.gap.review_on'),
      currency: column('text', 'atlas.gap.currency'),
      // What other funders, and the workspace itself, had given there when it was noted.
      grants_then: column('integer', 'atlas.gap.grants_then'),
      amount_then_minor: column('bigint', 'atlas.gap.amount_then_minor'),
      own_grants_then: column('integer', 'atlas.gap.own_grants_then'),
      own_amount_then_minor: column('bigint', 'atlas.gap.own_amount_then_minor'),
      created_at: column('timestamptz', 'atlas.gap.created_at'),
      closed_at: nullable('timestamptz', 'atlas.gap.closed_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
