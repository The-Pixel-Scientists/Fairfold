// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tenant's name, time zone, fiscal year and formats (ADR 0016, ADR 0064). A change writes a
// configuration version and `platform.tenant.updated`, with the changed values
// (all public or internal fields, which the audit writer keeps).

import { formatCountryOf } from '@pixel-scientists/domain/platform';
import type {
  ConfigDiff,
  getSettings,
  updateSettings,
} from '@pixel-scientists/domain/platform/settings';

import type { TenantTransaction } from '../../database.ts';
import type { Handler } from '../../routes/register.ts';
import { settingsTables } from './tables.ts';

async function readSettings(tx: TenantTransaction, tenant: string, lock = false) {
  const query = settingsTables(tx)
    .selectFrom('app.tenant')
    .select(['name', 'timezone', 'fiscal_year_start_month', 'formats', 'updated_at'])
    .where('id', '=', tenant);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirstOrThrow();
  return {
    name: row.name,
    timeZone: row.timezone,
    fiscalYearStartMonth: row.fiscal_year_start_month,
    formats: formatCountryOf(row.formats),
    updatedAt: row.updated_at.toISOString(),
  };
}

export const getSettingsHandler: Handler<typeof getSettings> = ({ tx, context }) =>
  readSettings(tx, context.session.tenant);

export const updateSettingsHandler: Handler<typeof updateSettings> = async ({
  tx,
  context,
  input,
}) => {
  const { name, timeZone, fiscalYearStartMonth } = input.body;
  const tenant = context.session.tenant;
  const before = await readSettings(tx, tenant, true);
  const formats = input.body.formats ?? before.formats;

  const diff: ConfigDiff<'platform.tenant'> = [];
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  if (before.name !== name) {
    diff.push({ field: 'name', from: before.name, to: name });
    changes['app.tenant.name'] = { before: before.name, after: name };
  }
  if (before.timeZone !== timeZone) {
    diff.push({ field: 'timeZone', from: before.timeZone, to: timeZone });
    changes['app.tenant.timezone'] = { before: before.timeZone, after: timeZone };
  }
  if (before.fiscalYearStartMonth !== fiscalYearStartMonth) {
    diff.push({
      field: 'fiscalYearStartMonth',
      from: before.fiscalYearStartMonth,
      to: fiscalYearStartMonth,
    });
    changes['app.tenant.fiscal_year_start_month'] = {
      before: before.fiscalYearStartMonth,
      after: fiscalYearStartMonth,
    };
  }
  if (before.formats !== formats) {
    diff.push({ field: 'formats', from: before.formats, to: formats });
    changes['app.tenant.formats'] = { before: before.formats, after: formats };
  }
  if (diff.length === 0) return before;

  const { updated_at: at } = await settingsTables(tx)
    .updateTable('app.tenant')
    .set({ name, timezone: timeZone, fiscal_year_start_month: fiscalYearStartMonth, formats })
    .where('id', '=', tenant)
    .returning('updated_at')
    .executeTakeFirstOrThrow();
  await context.config.record('platform.tenant', tenant, diff);
  await context.audit.record({ action: 'platform.tenant.updated', entityId: tenant, changes });
  return { name, timeZone, fiscalYearStartMonth, formats, updatedAt: at.toISOString() };
};
