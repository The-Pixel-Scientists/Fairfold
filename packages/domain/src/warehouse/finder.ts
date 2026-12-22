// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bid Manager's own warehouse tables (ADR 0016, #366): the funds an
// organisation follows with its newest fit check, its bids, and the reports
// due on the ones it won, so Reporting can say how many are won, how long a
// funder takes to answer and what came in.
//
// Only ids, codes, dates, amounts and the organisation's own names for a
// funder, a fund, a stage or a reason go, each internal in the
// classification map. What a bid says, its feedback, its notes, who works on
// it and who anybody is at a funder stay behind.
//
// A fund here is one that somebody else gives from. The warehouse calls it an
// opportunity, because its other tables call the organisation's own a programme.

import { column, nullable, type WarehouseTable } from './model.ts';

export const finderTables = {
  finder_opportunity: {
    module: 'finder',
    rows: 'Every fund the organisation follows, with its newest fit check, archived ones too.',
    key: 'id',
    columns: {
      id: column('uuid', 'finder.fund.id'),
      funder: column('text', 'finder.funder.name'),
      name: column('text', 'finder.fund.name'),
      currency: column('text', 'finder.fund.currency'),
      smallest_minor: nullable('bigint', 'finder.fund.smallest_minor'),
      largest_minor: nullable('bigint', 'finder.fund.largest_minor'),
      opens_on: nullable('date', 'finder.fund.opens_on'),
      closes_on: nullable('date', 'finder.fund.closes_on'),
      // The newest fit check: out of 100, whether a question that must be a yes was a no, and bid, wait or leave.
      fit_score: nullable('integer', 'finder.fit_check.score'),
      ruled_out: nullable('boolean', 'finder.fit_check.ruled_out'),
      fit_decision: nullable('text', 'finder.fit_check.decision'),
      checked_at: nullable('timestamptz', 'finder.fit_check.created_at'),
      created_at: column('timestamptz', 'finder.fund.created_at'),
      archived_at: nullable('timestamptz', 'finder.fund.archived_at'),
    },
  },
  finder_bid: {
    module: 'finder',
    rows: 'Every bid, whatever became of it, without what it says.',
    key: 'id',
    columns: {
      id: column('uuid', 'finder.bid.id'),
      opportunity_id: nullable('uuid', 'finder.bid.fund_id'),
      funder: column('text', 'finder.funder.name'),
      stage: column('text', 'finder.stage.name'),
      // What the stage means: preparing, sent, won, lost or dropped.
      state: column('text', 'finder.bid.state'),
      currency: column('text', 'finder.bid.currency'),
      asked_minor: nullable('bigint', 'finder.bid.asked_minor'),
      awarded_minor: nullable('bigint', 'finder.bid.awarded_minor'),
      deadline_on: nullable('date', 'finder.bid.deadline_on'),
      sent_on: nullable('date', 'finder.bid.sent_on'),
      expected_on: nullable('date', 'finder.bid.expected_on'),
      decided_on: nullable('date', 'finder.bid.decided_on'),
      reason: nullable('text', 'finder.choice.name'),
      created_at: column('timestamptz', 'finder.bid.created_at'),
    },
  },
  finder_report: {
    module: 'finder',
    rows: 'Every report due to a funder on a bid, without its name.',
    key: 'id',
    columns: {
      id: column('uuid', 'finder.bid_report.id'),
      bid_id: column('uuid', 'finder.bid_report.bid_id'),
      due_on: column('date', 'finder.bid_report.due_on'),
      sent_on: nullable('date', 'finder.bid_report.sent_on'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
