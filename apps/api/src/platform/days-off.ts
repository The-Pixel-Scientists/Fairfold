// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's days off (migration 0382): bank holidays and any other day it
// is closed. The policy has already checked the route's permission. The
// list is stored in date order, and a change is audited with the whole list
// before and after. Working-day deadlines read it through daysOffOf().

import type { DB as AppDB } from '@pixel-scientists/db/generated/app';
import { getDaysOff, updateDaysOff, type DaysOff } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../database.ts';
import { route, type Handler, type Route } from '../routes/register.ts';

type Tables = Pick<AppDB, 'app.tenant'>;

const db = (tx: TenantTransaction) => tx.$extendTables<Tables>();

/** The tenant's days off, `YYYY-MM-DD` in date order. */
export async function daysOffOf(tx: TenantTransaction, tenant: string): Promise<string[]> {
  const row = await db(tx)
    .selectFrom('app.tenant')
    .select((eb) => eb.cast<string>('days_off', 'text').as('days_off'))
    .where('id', '=', tenant)
    .executeTakeFirstOrThrow();
  // Read as text, {2026-12-25,2026-12-28}, so no date becomes an instant in some time zone.
  const list = row.days_off.slice(1, -1);
  return list === '' ? [] : list.split(',').toSorted();
}

export const getDaysOffHandler: Handler<typeof getDaysOff> = async ({
  tx,
  context,
}): Promise<DaysOff> => ({ dates: await daysOffOf(tx, context.session.tenant) });

export const updateDaysOffHandler: Handler<typeof updateDaysOff> = async ({
  tx,
  context,
  input,
}): Promise<DaysOff> => {
  const tenant = context.session.tenant;
  const before = await daysOffOf(tx, tenant);
  const after = input.body.dates.toSorted();
  if (before.join(',') !== after.join(',')) {
    await db(tx)
      .updateTable('app.tenant')
      .set({ days_off: after })
      .where('id', '=', tenant)
      .execute();
    await context.audit.record({
      action: 'platform.days_off.updated',
      entityId: tenant,
      changes: {
        'app.tenant.days_off': { before: before.join(','), after: after.join(',') },
      },
    });
  }
  return { dates: after };
};

export const daysOffRoutes: readonly Route[] = [
  route(getDaysOff, getDaysOffHandler),
  route(updateDaysOff, updateDaysOffHandler),
];
