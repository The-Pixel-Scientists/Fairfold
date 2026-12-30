// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Finance tells the other tools about the link to an accounts package,
// so that nothing is undone here while the package still counts it.

import { financeDb, type Tx } from './context.ts';

/**
 * Whether a sum that came in is in the accounts package, or on its way there.
 * One the package has since voided or deleted is not, as last asked.
 */
export async function sumSentToAccounts(tx: Tx, sumId: string): Promise<boolean> {
  const record = await financeDb(tx)
    .selectFrom('finance.accounts_record as r')
    .innerJoin('finance.accounts_link as l', 'l.id', 'r.link_id')
    .select('r.id')
    .where('r.kind', 'in', ['income', 'income_back', 'income_even'])
    .where('r.source_id', '=', sumId)
    .where('r.status', 'in', ['waiting', 'sent'])
    .where((eb) =>
      eb.or([
        eb('r.ledger_status', 'is', null),
        eb('r.ledger_status', 'not in', ['voided', 'missing']),
      ]),
    )
    .where('l.status', '<>', 'ended')
    .limit(1)
    .executeTakeFirst();
  return record !== undefined;
}
