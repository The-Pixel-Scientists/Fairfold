// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The deadlines of the bids a member is preparing, for their own calendar
// link (ADR 0093).

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

import { bidEntry } from '../contracts/index.ts';
import { bidRows } from './bid-rows.ts';
import type { Tx } from './context.ts';

const MOST = 200;

export async function bidCalendar(
  tx: Tx,
  membershipId: string,
  today: string,
): Promise<PathCalendarEntry[]> {
  const rows = await bidRows(tx)
    .where('b.owner_id', '=', membershipId)
    .where('b.state', '=', 'preparing')
    .where((eb) => {
      const from = eb.cast<Date>(eb.val(today), 'date');
      return eb('b.deadline_on', '>=', from);
    })
    .orderBy('b.deadline_on')
    .orderBy('b.id')
    .limit(MOST)
    .execute();
  return rows.flatMap((row) =>
    row.deadline_on === null ? [] : [bidEntry(row, row.deadline_on, `/bid-manager/bids/${row.id}`)],
  );
}
