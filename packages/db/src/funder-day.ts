// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Today where the funder is (#239), for module servers that compare a date
// with today: due dates, overdue reviews, periods that have ended, the last
// N days. Read in the request's transaction, where row-level security shows
// the session's own tenant row and nothing else.

import { todayIn } from '@pixel-scientists/domain/platform';
import type { Transaction } from 'kysely';

type TenantZone = { 'app.tenant': { id: string; timezone: string } };

/** Today's date, `YYYY-MM-DD`, in the time zone of the transaction's tenant. */
export async function funderToday(
  tx: Transaction<unknown>,
  now: Date = new Date(),
): Promise<string> {
  const row = await tx
    .$extendTables<TenantZone>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirst();
  return todayIn(row?.timezone ?? 'Europe/London', now);
}
