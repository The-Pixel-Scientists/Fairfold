// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When the parts of Bid Manager that are more than one row last changed, for
// refusing a save made from an older copy (ADR 0089). Each holds the rows as
// the save does.

import { finderDb, NEVER, type Tx } from './context.ts';

/** When a bid's budget was last written: its lines are written afresh each time. */
export async function budgetTime(tx: Tx, bidId: string): Promise<Date> {
  const { at } = await finderDb(tx)
    .selectFrom('finder.budget_line')
    .select((eb) => eb.fn.max<Date | null>('created_at').as('at'))
    .where('bid_id', '=', bidId)
    .executeTakeFirstOrThrow();
  return at ?? NEVER;
}

/** When a bid's questions were last added, moved or taken out. An answer written to one is not that. */
export async function questionOrderChange(tx: Tx, bidId: string): Promise<Date | null> {
  const bid = await finderDb(tx)
    .selectFrom('finder.bid')
    .select('questions_changed_at')
    .where('id', '=', bidId)
    .forUpdate()
    .executeTakeFirst();
  return bid?.questions_changed_at ?? null;
}

export async function budgetChange(tx: Tx, bidId: string): Promise<Date | null> {
  const bid = await finderDb(tx)
    .selectFrom('finder.bid')
    .select('id')
    .where('id', '=', bidId)
    .forUpdate()
    .executeTakeFirst();
  return bid === undefined ? null : budgetTime(tx, bidId);
}

/** The newest change to any row of a list that is put in order whole. Its rows are never deleted. */
export async function listChange(
  tx: Tx,
  table: 'finder.stage' | 'finder.fit_question',
): Promise<Date | null> {
  const rows = await finderDb(tx)
    .selectFrom(table)
    .select('updated_at')
    .orderBy('id')
    .forUpdate()
    .execute();
  return rows.length === 0
    ? null
    : new Date(Math.max(...rows.map((row) => row.updated_at.getTime())));
}
