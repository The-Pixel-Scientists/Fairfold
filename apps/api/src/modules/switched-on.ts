// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether the transaction's tenant has a module switched on, for a tool
// that reads or acts through another.

import { moduleOn, type ModuleId } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../database.ts';

type SwitchTables = { 'app.tenant_module': { module: string; enabled: boolean } };

export async function switchedOn(tx: TenantTransaction, module: ModuleId): Promise<boolean> {
  const stored = await tx
    .$extendTables<SwitchTables>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', module)
    .executeTakeFirst();
  return moduleOn(module, stored?.enabled);
}
