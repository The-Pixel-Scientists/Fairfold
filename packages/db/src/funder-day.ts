// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own settings that a module's server code writes and works
// dates with. Today where the funder is (#239), for module servers that compare a date
// with today: due dates, overdue reviews, periods that have ended, the last
// N days. Read in the request's transaction, where row-level security shows
// the session's own tenant row and nothing else. And the country whose number
// and date formats its emails and documents use (ADR 0064).

import { formatCountryOf, todayIn, type FormatCountry } from '@pixel-scientists/domain/platform';
import type { Transaction } from 'kysely';

type TenantSettings = { 'app.tenant': { id: string; timezone: string; formats: string } };

/** Today's date, `YYYY-MM-DD`, in the time zone of the transaction's tenant. */
export async function funderToday(
  tx: Transaction<unknown>,
  now: Date = new Date(),
): Promise<string> {
  const row = await tx
    .$extendTables<TenantSettings>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirst();
  return todayIn(row?.timezone ?? 'Europe/London', now);
}

/** The day each of some moments falls on for the funder, asked for once and used many times. */
export async function funderDays(tx: Transaction<unknown>): Promise<(at: Date) => string> {
  const row = await tx
    .$extendTables<TenantSettings>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirst();
  const timezone = row?.timezone ?? 'Europe/London';
  return (at) => todayIn(timezone, at);
}

/**
 * Whose formats an email, a document or a message to many people uses: the
 * funder's, never the signed-in member's own. Pass it to formatMoney(),
 * formatDay() and the rest, which on a server use the default without it.
 */
export async function funderFormats(tx: Transaction<unknown>): Promise<FormatCountry> {
  const row = await tx
    .$extendTables<TenantSettings>()
    .selectFrom('app.tenant')
    .select('formats')
    .executeTakeFirst();
  return formatCountryOf(row?.formats);
}
