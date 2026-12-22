// SPDX-License-Identifier: AGPL-3.0-or-later
//
// finder's rows for the organisation's own warehouse (ADR 0036): funds with
// the newest fit check, bids, and the reports due on won ones. Never what a
// bid, a note or a funder's feedback says, and never a person: a bid's owner
// is a member of staff, so it stays here.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { finderDb, iso, isoOrNull, numOrNull, type Tx } from './context.ts';

export const finderWarehouse: WarehouseContribution<'finder', Tx> = {
  module: 'finder',
  contractVersion: 1,
  tables: {
    async finder_opportunity(tx) {
      const rows = await finderDb(tx)
        .selectFrom('finder.fund as f')
        .innerJoin('finder.funder as r', 'r.id', 'f.funder_id')
        .leftJoinLateral(
          (eb) =>
            eb
              .selectFrom('finder.fit_check as c')
              .select(['c.score', 'c.ruled_out', 'c.decision', 'c.created_at'])
              .whereRef('c.fund_id', '=', 'f.id')
              .orderBy('c.created_at', 'desc')
              .orderBy('c.id', 'desc')
              .limit(1)
              .as('fit'),
          (join) => join.onTrue(),
        )
        .select((eb) => [
          'f.id',
          'r.name as funder',
          'f.name',
          'f.currency',
          'f.smallest_minor',
          'f.largest_minor',
          eb.cast<string | null>('f.opens_on', 'text').as('opens_on'),
          eb.cast<string | null>('f.closes_on', 'text').as('closes_on'),
          'fit.score as fit_score',
          'fit.ruled_out',
          'fit.decision as fit_decision',
          'fit.created_at as checked_at',
          'f.created_at',
          'f.archived_at',
        ])
        .orderBy('f.created_at')
        .orderBy('f.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        smallest_minor: numOrNull(row.smallest_minor),
        largest_minor: numOrNull(row.largest_minor),
        checked_at: isoOrNull(row.checked_at),
        created_at: iso(row.created_at),
        archived_at: isoOrNull(row.archived_at),
      }));
    },
    async finder_bid(tx) {
      const rows = await finderDb(tx)
        .selectFrom('finder.bid as b')
        .innerJoin('finder.funder as r', 'r.id', 'b.funder_id')
        .innerJoin('finder.stage as s', 's.id', 'b.stage_id')
        .leftJoin('finder.choice as c', 'c.id', 'b.reason_id')
        .select((eb) => [
          'b.id',
          'b.fund_id as opportunity_id',
          'r.name as funder',
          's.name as stage',
          'b.state',
          'b.currency',
          'b.asked_minor',
          'b.awarded_minor',
          eb.cast<string | null>('b.deadline_on', 'text').as('deadline_on'),
          eb.cast<string | null>('b.sent_on', 'text').as('sent_on'),
          eb.cast<string | null>('b.expected_on', 'text').as('expected_on'),
          eb.cast<string | null>('b.decided_on', 'text').as('decided_on'),
          'c.name as reason',
          'b.created_at',
        ])
        .orderBy('b.created_at')
        .orderBy('b.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        asked_minor: numOrNull(row.asked_minor),
        awarded_minor: numOrNull(row.awarded_minor),
        created_at: iso(row.created_at),
      }));
    },
    async finder_report(tx) {
      return finderDb(tx)
        .selectFrom('finder.bid_report')
        .select((eb) => [
          'id',
          'bid_id',
          eb.cast<string>('due_on', 'text').as('due_on'),
          eb.cast<string | null>('sent_on', 'text').as('sent_on'),
        ])
        .orderBy('due_on')
        .orderBy('id')
        .execute();
    },
  },
};
