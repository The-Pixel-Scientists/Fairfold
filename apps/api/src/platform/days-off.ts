// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's days off (migration 0382): bank holidays and any other day it
// is closed. The policy has already checked the route's permission. The
// list is stored in date order, and a change is audited with the whole list
// before and after. Working-day deadlines read it through daysOffOf().

import type { DB as AppDB } from '@pixel-scientists/db/generated/app';
import {
  dayOffMessage,
  EARLIEST_DAY_OFF,
  getDaysOff,
  isEnteredDay,
  updateDaysOff,
  type DaysOff,
} from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../database.ts';
import { ApiError } from '../problems.ts';
import { route, type Handler, type Route } from '../routes/register.ts';
import { tenantChange } from '../routes/stale.ts';

type Tables = Pick<AppDB, 'app.tenant'>;

const db = (tx: TenantTransaction) => tx.$extendTables<Tables>();

async function readDaysOff(tx: TenantTransaction, tenant: string) {
  const row = await db(tx)
    .selectFrom('app.tenant')
    .select((eb) => [eb.cast<string>('days_off', 'text').as('days_off'), 'updated_at'])
    .where('id', '=', tenant)
    .executeTakeFirstOrThrow();
  // Read as text, {2026-12-25,2026-12-28}, so no date becomes an instant in some time zone.
  const list = row.days_off.slice(1, -1);
  return {
    dates: list === '' ? [] : list.split(',').toSorted(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The tenant's days off, `YYYY-MM-DD` in date order. */
export const daysOffOf = async (tx: TenantTransaction, tenant: string): Promise<string[]> =>
  (await readDaysOff(tx, tenant)).dates;

export const getDaysOffHandler: Handler<typeof getDaysOff> = async ({
  tx,
  context,
}): Promise<DaysOff> => readDaysOff(tx, context.session.tenant);

export const updateDaysOffHandler: Handler<typeof updateDaysOff> = async ({
  tx,
  context,
  input,
}): Promise<DaysOff> => {
  const tenant = context.session.tenant;
  const before = await daysOffOf(tx, tenant);
  const wrong = input.body.dates.findIndex(
    (date) => !before.includes(date) && !isEnteredDay(date, EARLIEST_DAY_OFF),
  );
  if (wrong !== -1) {
    throw new ApiError(400, dayOffMessage, {
      errors: [{ field: `body.dates.${String(wrong)}`, message: dayOffMessage }],
    });
  }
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
  return readDaysOff(tx, tenant);
};

export const daysOffRoutes: readonly Route[] = [
  route(getDaysOff, getDaysOffHandler),
  route(updateDaysOff, updateDaysOffHandler, tenantChange),
];
