// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own permissions for its roles (migration 0199): a changed
// shipped role, or a role of its own. Read in the caller's tenant, which
// row-level security sets; pass them to permissionsFor() in the domain
// package, which counts only what a funder may grant.

import type { Kysely } from 'kysely';

export interface TenantRoleRow {
  readonly key: string;
  readonly permissions: readonly string[];
}

type RoleTables = { 'app.tenant_role': { key: string; permissions: string[] } };

/** The tenant's role rows: key and permissions. Any transaction or database handle in the tenant will do. */
export async function tenantRoleRows(db: object): Promise<TenantRoleRow[]> {
  return (db as unknown as Kysely<RoleTables>)
    .selectFrom('app.tenant_role')
    .select(['key', 'permissions'])
    .execute();
}
