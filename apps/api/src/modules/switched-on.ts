// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether the transaction's tenant has a module switched on, for a tool
// that reads or acts through another.

import { moduleOn, type ModuleId } from '@pixel-scientists/domain/platform';

import { funderDays } from '@pixel-scientists/db';

import type { TenantTransaction } from '../database.ts';

type SwitchTables = {
  'app.tenant_module': { module: string; enabled: boolean; updated_at: Date };
};

export async function switchedOn(tx: TenantTransaction, module: ModuleId): Promise<boolean> {
  const stored = await tx
    .$extendTables<SwitchTables>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', module)
    .executeTakeFirst();
  return moduleOn(module, stored?.enabled);
}

/**
 * The funder's day the module was last switched on, or null where it is off.
 * Only a switch writes the row, so when it was written is when it was switched.
 */
export async function switchedOnSince(
  tx: TenantTransaction,
  module: ModuleId,
): Promise<string | null> {
  const stored = await tx
    .$extendTables<SwitchTables>()
    .selectFrom('app.tenant_module')
    .select(['enabled', 'updated_at'])
    .where('module', '=', module)
    .executeTakeFirst();
  return stored?.enabled === true ? (await funderDays(tx))(stored.updated_at) : null;
}
