// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funds another tool offers to link a record to, such as a gift given
// for one purpose in Fundraising. The caller's route holds the permission.

import { fundsDb, type Tx } from './context.ts';

/** A fund as another tool names it. */
export interface FundName {
  readonly id: string;
  readonly name: string;
  readonly open: boolean;
}

/** Every fund by name, closed ones included. */
export async function namedFunds(tx: Tx): Promise<readonly FundName[]> {
  const rows = await fundsDb(tx)
    .selectFrom('funds.fund')
    .select(['id', 'name', 'closed_at'])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('id')
    .execute();
  return rows.map((row) => ({ id: row.id, name: row.name, open: row.closed_at === null }));
}
