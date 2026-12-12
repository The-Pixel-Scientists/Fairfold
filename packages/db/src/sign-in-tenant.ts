// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tenant a sign-in or callback URL names, before anyone has signed in
// (ADR 0003, tenant source 4): single sign-on reads and writes that
// tenant's SSO rows as app_auth to start and finish a sign-in. The
// package's entry point leaves it out, and Semgrep lets only
// apps/api/src/auth import it (infra/semgrep/auth-helpers.yaml).

import { sql, type Kysely } from 'kysely';

import { trustedTenantId, type TenantId } from './tenant-context.ts';

/** The active tenant `slug` names, or undefined for any other slug. As app_auth. */
export async function signInTenant<DB>(
  db: Kysely<DB>,
  slug: string,
): Promise<TenantId | undefined> {
  const { rows } = await sql<{ id: string }>`
    SELECT id FROM app.public_tenant(${slug})
  `.execute(db);
  const [row] = rows;
  return row === undefined ? undefined : trustedTenantId(row.id);
}
