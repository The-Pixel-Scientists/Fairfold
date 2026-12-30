// SPDX-License-Identifier: AGPL-3.0-or-later

import { todayIn } from '@pixel-scientists/domain/platform';

import type { Tx } from './tables.ts';

export type DayOf = (instant: Date) => string;

/** Which day an instant is where the funder is. */
export async function funderDays(tx: Tx): Promise<DayOf> {
  const tenant = await tx
    .$extendTables<{ 'app.tenant': { timezone: string } }>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirst();
  return (instant) => todayIn(tenant?.timezone ?? 'Europe/London', instant);
}
