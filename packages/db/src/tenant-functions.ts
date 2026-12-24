// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Calls to the approved definer functions of migration 0006 (ADR 0019).
// None of them sets a tenant, so run them outside withTenant(). Only
// createTenant() makes a TenantId: the id app.create_tenant() returns is ADR
// 0019's tenant source for the operator command, and Semgrep keeps every
// other caller out. withTenantAt() finds an existing tenant for the
// operator's second invitation (#152) from the worker's fan-out, and
// currentRestore() lists every tenant of a restored database (ADR 0011).
// Semgrep keeps both to the operator too.

import type { LogoType, Preset } from '@pixel-scientists/domain/platform';
import { tenantNameSchema, type ThemeTokens } from '@pixel-scientists/domain/platform/settings';
import { sql, type Kysely, type Transaction } from 'kysely';

import { trustedTenantId, withTenant, type TenantId } from './tenant-context.ts';

/** An active tenant's public face. Its id is not a TenantId and sets no tenant. */
export interface PublicTenantRow {
  readonly id: string;
  readonly name: string;
  readonly theme: ThemeTokens;
  /** The funder's stored tokens, or null. Unchecked: parse with tokenSetSchema before use. */
  readonly tokens: unknown;
  /** The stored country for numbers and dates: read it with formatCountryOf(). */
  readonly formats: string;
  /** Whether the funder has published CSS of its own for the portal. */
  readonly hasPortalCss: boolean;
}

/** An active tenant's public face, or undefined for any other slug. As app_api or app_auth. */
export async function publicTenant<DB>(
  db: Kysely<DB>,
  slug: string,
): Promise<PublicTenantRow | undefined> {
  const { rows } = await sql<{
    id: string;
    name: string;
    brand_colour: string;
    preset: Preset;
    has_logo: boolean;
    tokens: unknown;
    formats: string;
    has_portal_css: boolean;
  }>`
    SELECT id, name, brand_colour, preset, has_logo, tokens, formats, has_portal_css
      FROM app.public_tenant(${slug})
  `.execute(db);
  const [row] = rows;
  return (
    row && {
      id: row.id,
      name: row.name,
      theme: { brandColour: row.brand_colour, preset: row.preset, hasLogo: row.has_logo },
      tokens: row.tokens,
      formats: row.formats,
      hasPortalCss: row.has_portal_css,
    }
  );
}

/** An active tenant's logo and its checked type, or undefined. As app_api. */
export async function publicTenantLogo<DB>(
  db: Kysely<DB>,
  slug: string,
): Promise<{ logo: Buffer; logoType: LogoType } | undefined> {
  const { rows } = await sql<{ logo: Buffer; logo_type: LogoType }>`
    SELECT logo, logo_type FROM app.public_tenant_logo(${slug})
  `.execute(db);
  const [row] = rows;
  return row && { logo: row.logo, logoType: row.logo_type };
}

/**
 * The CSS an active tenant published for its portal, or with an id the draft
 * that has it, or undefined. It is as the funder wrote it: never serve it
 * before it is cleaned. As app_api.
 */
export async function publicPortalCss<DB>(
  db: Kysely<DB>,
  slug: string,
  draftId: string | null,
): Promise<string | undefined> {
  const { rows } = await sql<{ css: string }>`
    SELECT css FROM app.public_portal_css(${slug}, ${draftId}::uuid)
  `.execute(db);
  return rows[0]?.css;
}

export interface SessionMembership {
  readonly membershipId: string;
  /** Not a TenantId: switching to it makes a new session (ADR 0010). */
  readonly tenantId: string;
  readonly slug: string;
  readonly name: string;
  readonly roles: readonly string[];
}

/**
 * The active memberships, in active tenants, of the user of the live,
 * MFA-complete session whose token hashes to `tokenHash`; none otherwise.
 * As app_api.
 */
export async function sessionMemberships<DB>(
  db: Kysely<DB>,
  tokenHash: Uint8Array,
): Promise<SessionMembership[]> {
  const { rows } = await sql<{
    membership_id: string;
    tenant_id: string;
    slug: string;
    name: string;
    roles: string[];
  }>`
    SELECT membership_id, tenant_id, slug, name, roles
      FROM auth.session_memberships(${Buffer.from(tokenHash)})
  `.execute(db);
  return rows.map((row) => ({
    membershipId: row.membership_id,
    tenantId: row.tenant_id,
    slug: row.slug,
    name: row.name,
    roles: row.roles,
  }));
}

/**
 * Create a tenant and return its id, for the operator command alone, as
 * app_worker. The name must pass tenantNameSchema, and is stored trimmed;
 * the table's checks refuse a bad, reserved or taken slug.
 */
export async function createTenant<DB>(
  db: Kysely<DB>,
  tenant: { readonly slug: string; readonly name: string },
) {
  const name = tenantNameSchema.parse(tenant.name);
  const { rows } = await sql<{ id: string }>`
    SELECT app.create_tenant(${tenant.slug}, ${name}) AS id
  `.execute(db);
  const id = rows[0]?.id;
  if (!id) throw new Error('app.create_tenant() returned no id.');
  return trustedTenantId(id);
}

/**
 * Run `work` in a transaction of the active tenant whose address is `slug`,
 * for the operator command alone, as app_worker. The tenant is found through
 * the app.tenant_ids() fan-out (ADR 0019's sources), one transaction per
 * tenant until its own row, the only one row-level security shows, has that
 * slug. Undefined when no active tenant has it.
 */
export async function withTenantAt<DB, T>(
  db: Kysely<DB>,
  slug: string,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<{ readonly result: T } | undefined> {
  const { rows } = await sql<{ id: string }>`SELECT app.tenant_ids() AS id`.execute(db);
  for (const { id } of rows) {
    const found = await withTenant(db, trustedTenantId(id), async (trx) => {
      const { rows: own } = await sql<{ slug: string }>`SELECT slug FROM app.tenant`.execute(trx);
      return own[0]?.slug === slug ? { result: await work(trx) } : undefined;
    });
    if (found !== undefined) return found;
  }
  return undefined;
}

/** A restore under way: its request id, and every tenant of the restored database. */
export interface Restore {
  readonly requestId: string;
  readonly tenants: readonly TenantId[];
}

/**
 * The restore under way, for the operator's command that erases people again
 * after one, as app_worker, or undefined outside restore mode (ADR 0011).
 * In restore mode app.tenant_ids() lists every tenant, whatever its status.
 */
export async function currentRestore<DB>(db: Kysely<DB>): Promise<Restore | undefined> {
  const { rows } = await sql<{ request_id: string; tenants: string[] }>`
    SELECT m.request_id, ARRAY(SELECT app.tenant_ids()) AS tenants
      FROM app.restore_mode m WHERE m.active
  `.execute(db);
  const [mode] = rows;
  return mode && { requestId: mode.request_id, tenants: mode.tenants.map(trustedTenantId) };
}
