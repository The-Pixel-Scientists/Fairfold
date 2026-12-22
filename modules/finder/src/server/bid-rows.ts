// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bids as every list shows them, so a bid reads the same on its funder's
// page, its fund's page, the board and the list.

import type { BidSummary, StageKind } from '../contracts/index.ts';
import { daysBetween, finderDb, numOrNull, type FinderDependencies, type Tx } from './context.ts';

/** Every bid with the names beside it, for a caller to narrow, order and page. */
export const bidRows = (tx: Tx) =>
  finderDb(tx)
    .selectFrom('finder.bid as b')
    .innerJoin('finder.funder as r', 'r.id', 'b.funder_id')
    .leftJoin('finder.fund as f', 'f.id', 'b.fund_id')
    .innerJoin('finder.stage as s', 's.id', 'b.stage_id')
    .select((eb) => [
      'b.id',
      'b.title',
      'b.funder_id',
      'r.name as funder',
      'b.fund_id',
      'f.name as fund',
      'b.stage_id',
      's.name as stage',
      'b.state',
      'b.owner_id',
      'b.currency',
      'b.asked_minor',
      'b.awarded_minor',
      eb.cast<string | null>('b.deadline_on', 'text').as('deadline_on'),
      eb.cast<string | null>('b.expected_on', 'text').as('expected_on'),
      eb.cast<string | null>('b.sent_on', 'text').as('sent_on'),
      eb.cast<string | null>('b.decided_on', 'text').as('decided_on'),
    ]);

export type BidRow = Awaited<ReturnType<ReturnType<typeof bidRows>['execute']>>[number];

export function summaryOf(
  row: BidRow,
  today: string,
  names: ReadonlyMap<string, string | null>,
): BidSummary {
  return {
    id: row.id,
    title: row.title,
    funder: { id: row.funder_id, name: row.funder },
    fund: row.fund_id === null ? null : { id: row.fund_id, name: row.fund ?? '' },
    stage: { id: row.stage_id, name: row.stage, kind: row.state as StageKind },
    owner: { id: row.owner_id, name: names.get(row.owner_id) ?? null },
    currency: row.currency,
    askedMinor: numOrNull(row.asked_minor),
    awardedMinor: numOrNull(row.awarded_minor),
    deadlineOn: row.deadline_on,
    expectedOn: row.expected_on,
    sentOn: row.sent_on,
    decidedOn: row.decided_on,
    daysLeft:
      row.state !== 'preparing' || row.deadline_on === null
        ? null
        : daysBetween(today, row.deadline_on),
  };
}

export async function summaries(
  tx: Tx,
  deps: Pick<FinderDependencies, 'members' | 'today'>,
  rows: readonly BidRow[],
): Promise<BidSummary[]> {
  if (rows.length === 0) return [];
  const names = await deps.members(tx, [...new Set(rows.map((row) => row.owner_id))]);
  const today = await deps.today(tx);
  return rows.map((row) => summaryOf(row, today, names));
}
