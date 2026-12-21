// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own years (#349): awards and payments over time count in the
// financial year they fall in, from the month the funder's year starts
// (Settings > General), and are named as its accounts name them.

import type { Tx } from '../programme/tables.ts';

type YearTables = { 'app.tenant': { id: string; fiscal_year_start_month: number } };

/** The month, 1 to 12, the funder's financial year starts in: the session's tenant is the one row it sees. */
export async function yearStartMonth(tx: Tx): Promise<number> {
  const row = await tx
    .$extendTables<YearTables>()
    .selectFrom('app.tenant')
    .select('fiscal_year_start_month')
    .executeTakeFirst();
  return row?.fiscal_year_start_month ?? 1;
}

/** The calendar year the financial year holding `isoDate` starts in, for a year from month `start`. */
export function yearOfDay(isoDate: string, start: number): number {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  return month >= start ? year : year - 1;
}

/** "2026" for a year that starts in January; "2025/26" for one that starts later in 2025. */
export function yearName(startYear: number, start: number): string {
  if (start === 1) return String(startYear);
  return `${String(startYear)}/${String((startYear + 1) % 100).padStart(2, '0')}`;
}
