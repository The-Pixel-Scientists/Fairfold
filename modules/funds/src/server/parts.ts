// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fund Accounting tells the other tools (ADR 0072, ADR 0073): the
// organisation's funds, and which of them each award and payment draws on.
// Payments codes what it sends to the accounts package by it.

import { fundsDb, type Tx } from './context.ts';
import { readSettings } from './settings.ts';

/** One fund's part of an award or a payment. */
export interface FundPart {
  readonly fundId: string;
  readonly amountMinor: number;
}

/** Every fund by name, and the parts of each award and payment by its id, in the order they were saved. */
export async function fundParts(tx: Tx): Promise<{
  readonly funds: readonly {
    readonly id: string;
    readonly name: string;
    readonly code: string | null;
  }[];
  readonly parts: ReadonlyMap<string, readonly FundPart[]>;
  /** Where income goes that nobody chose a fund for, if the organisation says. */
  readonly incomeFundId: string | null;
}> {
  const db = fundsDb(tx);
  const funds = await db
    .selectFrom('funds.fund')
    .select(['id', 'name', 'code'])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('id')
    .execute();
  const rows = await db
    .selectFrom('funds.allocation')
    .select(['source_id', 'fund_id', 'amount_minor'])
    // The order a penny left over is given out in, as the fund's own figures give it.
    .orderBy('created_at')
    .orderBy('amount_minor', 'desc')
    .orderBy('fund_id')
    .execute();
  const parts = new Map<string, FundPart[]>();
  for (const row of rows) {
    const some = parts.get(row.source_id) ?? [];
    some.push({ fundId: row.fund_id, amountMinor: Number(row.amount_minor) });
    parts.set(row.source_id, some);
  }
  return { funds, parts, incomeFundId: (await readSettings(tx)).incomeFundId };
}
