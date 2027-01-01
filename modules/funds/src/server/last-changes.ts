// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When what Fund Accounting keeps was last changed, where no row says so by
// itself, for refusing a save made from an older copy of it (ADR 0089).

import { fundsDb, type Tx } from './context.ts';

/** What a route is registered with, to refuse a save from an older copy. */
interface Checked {
  readonly lastChange: (tx: Tx, params: Readonly<Record<string, string>>) => Promise<Date | null>;
}

/** What nothing has been set for yet: the time no change can have, so that the first save is checked too. */
export const NEVER = new Date(0);

/** One fund's budget for one period. */
export const budgetChange: Checked = {
  lastChange: async (tx, { fundId = '', periodId = '' }) => {
    const row = await fundsDb(tx)
      .selectFrom('funds.budget')
      .select('updated_at')
      .where('fund_id', '=', fundId)
      .where('period_id', '=', periodId)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? NEVER;
  },
};

/**
 * When the funds of an award, a project or a payment were last chosen. A save
 * writes each row again but for the part of a closed fund, which stays as it
 * was, so the newest row says when. A millisecond for each row makes the time
 * move where the last save only took a fund off and left a closed one's.
 */
export function chosenAt(rows: readonly { readonly chosenAt: Date }[]): Date {
  return rows.length === 0
    ? NEVER
    : new Date(Math.max(...rows.map((row) => row.chosenAt.getTime())) + rows.length);
}

/** The funds chosen for the award or project the path names, or for the payment it names. */
export const allocationChange = (param: 'awardId' | 'paymentId'): Checked => ({
  lastChange: async (tx, params) => {
    const sourceId = params[param] ?? '';
    await tx
      .selectNoFrom((eb) =>
        eb
          .fn('pg_advisory_xact_lock', [
            eb.fn('hashtextextended', [
              eb.fn('concat', [
                eb.cast(eb.fn('app.current_tenant_id', []), 'text'),
                eb.cast(eb.val(`:funds.allocation:${sourceId}`), 'text'),
              ]),
              eb.cast(eb.val(0), 'bigint'),
            ]),
          ])
          .as('locked'),
      )
      .execute();
    const rows = await fundsDb(tx)
      .selectFrom('funds.allocation')
      .select('created_at as chosenAt')
      .where('source_id', '=', sourceId)
      .execute();
    return chosenAt(rows);
  },
});
