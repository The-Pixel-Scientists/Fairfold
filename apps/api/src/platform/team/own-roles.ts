// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The roles an organisation has made itself, by key and name, for the
// screens and tools that name a role (#1186).

import { isCustomRole } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../database.ts';

export interface OwnRole {
  readonly id: string;
  readonly name: string;
}

/** By name. A shipped role the organisation has changed is not one of these. */
export async function listOwnRoles(tx: TenantTransaction): Promise<readonly OwnRole[]> {
  const rows = await tx
    .$extendTables<{ 'app.tenant_role': { key: string; name: string | null } }>()
    .selectFrom('app.tenant_role')
    .select(['key', 'name'])
    .orderBy((eb) => eb.fn('lower', ['name']))
    .orderBy('key')
    .execute();
  return rows
    .filter(({ key }) => isCustomRole(key))
    .map(({ key, name }) => ({ id: key, name: name ?? key }));
}
