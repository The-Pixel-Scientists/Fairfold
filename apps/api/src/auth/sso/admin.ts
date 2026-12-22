// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Setting up a tenant's single sign-on (ADR 0010, SSO), for the console's
// administration routes (platform/sso). Only the auth module reaches the
// auth schema, so the routes call these, which work as app_auth inside the
// tenant's own transaction; the routes check the permission and step-up
// first and record the audit events.
//
// OIDC only in this release: a SAML provider is refused on save with a
// field problem. The discovery document is fetched once on save and its
// endpoints are checked (endpoints.ts); the client secret is sealed at rest
// (secrets.ts) and never answered. A domain is claimed with a random token
// and counts once its DNS TXT record holds that token; a domain another
// tenant has verified is refused only after the proof, with a message that
// names no tenant.

import { randomUUID } from 'node:crypto';

import { withTenant, type Kysely, type TenantId, type Transaction } from '@pixel-scientists/db';
import { apiBasePath } from '@pixel-scientists/domain/api';
import type {
  addProviderSchema,
  addedDomainSchema,
  changeProviderSchema,
  ssoDomainSchema,
  ssoProviderListSchema,
  ssoProviderSchema,
} from '@pixel-scientists/domain/auth';
import { messages } from '@pixel-scientists/domain/platform';
import type { z } from 'zod';

import { ApiError } from '../../problems.ts';
import {
  checkDnsProof,
  dnsRecord,
  newDnsToken,
  normaliseDomain,
  type TxtLookup,
} from './domains.ts';
import { discover, refused } from './endpoints.ts';
import { sealSecret, type SsoSecretKeys } from './secrets.ts';
import type { SsoTables } from './tables.ts';

export type SsoProvider = z.infer<typeof ssoProviderSchema>;
export type SsoProviderList = z.infer<typeof ssoProviderListSchema>;
export type SsoDomain = z.infer<typeof ssoDomainSchema>;
export type AddedDomain = z.infer<typeof addedDomainSchema>;
type AddProvider = z.infer<typeof addProviderSchema>;
type ChangeProvider = z.infer<typeof changeProviderSchema>;

/** The tenant a change is for, with its slug for the addresses the provider needs. */
export interface SsoTenant {
  readonly id: TenantId;
  readonly slug: string;
}

/** What a change did, for the audit event. Never a secret. */
export interface SsoChange<T> {
  readonly value: T;
  readonly name: string;
  /** The columns whose values changed, by name. */
  readonly changed: readonly string[];
}

export interface SsoAdmin {
  list(tenant: SsoTenant): Promise<SsoProviderList>;
  read(tenant: SsoTenant, providerId: string): Promise<SsoProvider>;
  add(tenant: SsoTenant, actor: string, body: AddProvider): Promise<SsoChange<SsoProvider>>;
  change(
    tenant: SsoTenant,
    actor: string,
    providerId: string,
    body: ChangeProvider,
  ): Promise<SsoChange<SsoProvider>>;
  remove(tenant: SsoTenant, providerId: string): Promise<SsoChange<null>>;
  addDomain(
    tenant: SsoTenant,
    actor: string,
    providerId: string,
    domain: string,
  ): Promise<SsoChange<AddedDomain>>;
  verifyDomain(
    tenant: SsoTenant,
    actor: string,
    providerId: string,
    domainId: string,
  ): Promise<SsoChange<SsoDomain>>;
  removeDomain(tenant: SsoTenant, providerId: string, domainId: string): Promise<SsoChange<null>>;
  /** A claim and the DNS record that proves it, as adding it answered. */
  domainRecord(tenant: SsoTenant, providerId: string, domainId: string): Promise<AddedDomain>;
}

export interface SsoAdminDependencies {
  /** The auth database, as app_auth. */
  readonly auth: Kysely<unknown>;
  readonly keys: SsoSecretKeys;
  /** The console's address, with its path prefix on a single host. */
  readonly consoleBase: string;
  /** Tests give a stand-in; the global fetch, through the checked dispatcher, otherwise. */
  readonly fetcher?: typeof fetch;
  readonly lookupTxt: TxtLookup;
}

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

const samlLater = () =>
  refused([{ field: 'body.kind', message: messages.ssoSamlNotYet }], 'sso_saml_not_served');

/** Where the provider sends the browser back to, which the administrator registers with it. */
export const redirectUriFor = (consoleBase: string, slug: string, providerId: string): string =>
  `${consoleBase}${apiBasePath}/auth/tenants/${slug}/sso/oidc/${providerId}/callback`;

type Db = Transaction<SsoTables>;

const asSso = (trx: Transaction<unknown>): Db => trx.$extendTables<SsoTables>();

async function domainsOf(db: Db, providerId: string): Promise<SsoDomain[]> {
  const rows = await db
    .selectFrom('auth.sso_domain')
    .select(['id', 'domain', 'state', 'verified_at'])
    .where('provider_id', '=', providerId)
    .orderBy('domain')
    .execute();
  return rows.map(domainView);
}

const domainView = (row: {
  id: string;
  domain: string;
  state: 'pending' | 'verified';
  verified_at: Date | null;
}): SsoDomain => ({
  id: row.id,
  domain: row.domain,
  status: row.state,
  verifiedAt: row.verified_at?.toISOString() ?? null,
});

const sameList = (typed: readonly string[], stored: readonly string[] | null): boolean =>
  JSON.stringify(typed) === JSON.stringify(stored ?? []);

const PROVIDER_COLUMNS = [
  'id',
  'kind',
  'name',
  'issuer',
  'client_id',
  'mfa_amr',
  'mfa_acr',
  'entity_id',
  'sso_url',
  'mfa_contexts',
  'sp_certificate',
  'updated_at',
] as const;

export function ssoAdmin(deps: SsoAdminDependencies): SsoAdmin {
  const inTenant = <T>(tenant: SsoTenant, work: (db: Db) => Promise<T>): Promise<T> =>
    withTenant(deps.auth, tenant.id, (trx) => work(asSso(trx)));

  async function view(db: Db, tenant: SsoTenant, providerId: string): Promise<SsoProvider> {
    const row = await db
      .selectFrom('auth.sso_provider')
      .select(PROVIDER_COLUMNS)
      .where('id', '=', providerId)
      .executeTakeFirst();
    if (row === undefined) throw notFound();
    const base = {
      id: row.id,
      name: row.name,
      domains: await domainsOf(db, row.id),
      updatedAt: row.updated_at.toISOString(),
    };
    if (row.kind === 'oidc') {
      return {
        ...base,
        kind: 'oidc',
        issuer: row.issuer ?? '',
        clientId: row.client_id ?? '',
        mfa: { amr: row.mfa_amr ?? [], acr: row.mfa_acr ?? [] },
        redirectUri: redirectUriFor(deps.consoleBase, tenant.slug, row.id),
      };
    }
    // A SAML provider can only come from the database here; it is shown, never served.
    return {
      ...base,
      kind: 'saml',
      entityId: row.entity_id ?? '',
      ssoUrl: row.sso_url ?? '',
      certificates: [],
      mfaContexts: row.mfa_contexts ?? [],
      sp: {
        entityId: `${deps.consoleBase}${apiBasePath}/auth/tenants/${tenant.slug}/sso/saml/${row.id}`,
        acsUrl: `${deps.consoleBase}${apiBasePath}/auth/tenants/${tenant.slug}/sso/saml/${row.id}/acs`,
        signs: row.sp_certificate !== null,
      },
    };
  }

  const sealed = (tenant: SsoTenant, providerId: string, secret: string) => {
    const { sealed: value, keyVersion } = sealSecret(
      deps.keys,
      { column: 'client_secret', providerId, tenantId: tenant.id },
      secret,
    );
    return { client_secret: value, key_version: keyVersion };
  };

  return {
    list: (tenant) =>
      inTenant(tenant, async (db) => ({
        providers: (
          await db
            .selectFrom('auth.sso_provider')
            .select(['id', 'kind', 'name', 'updated_at'])
            .orderBy('name')
            .orderBy('id')
            .execute()
        ).map((row) => ({
          id: row.id,
          kind: row.kind,
          name: row.name,
          updatedAt: row.updated_at.toISOString(),
        })),
      })),

    read: (tenant, providerId) => inTenant(tenant, (db) => view(db, tenant, providerId)),

    async add(tenant, actor, body) {
      if (body.kind !== 'oidc') throw samlLater();
      // Outside the transaction: a slow provider holds no connection.
      const endpoints = await discover(body.issuer, deps.fetcher);
      const id = randomUUID();
      return inTenant(tenant, async (db) => {
        await db
          .insertInto('auth.sso_provider')
          .values({
            tenant_id: tenant.id,
            id,
            kind: 'oidc',
            name: body.name,
            issuer: endpoints.issuer,
            client_id: body.clientId,
            ...sealed(tenant, id, body.clientSecret),
            authorization_endpoint: endpoints.authorizationEndpoint,
            token_endpoint: endpoints.tokenEndpoint,
            jwks_uri: endpoints.jwksUri,
            userinfo_endpoint: endpoints.userinfoEndpoint,
            mfa_amr: [...body.mfa.amr],
            mfa_acr: [...body.mfa.acr],
            created_by: actor,
            updated_by: actor,
          })
          .execute();
        return {
          value: await view(db, tenant, id),
          name: body.name,
          changed: ['name', 'issuer', 'client_id', 'client_secret', 'mfa_amr', 'mfa_acr'],
        };
      });
    },

    async change(tenant, actor, providerId, body) {
      if (body.kind !== 'oidc') throw samlLater();
      const before = await inTenant(tenant, (db) =>
        db
          .selectFrom('auth.sso_provider')
          .select(['kind', 'name', 'issuer', 'client_id', 'mfa_amr', 'mfa_acr'])
          .where('id', '=', providerId)
          .executeTakeFirst(),
      );
      if (before === undefined) throw notFound();
      if (before.kind !== 'oidc') {
        throw refused([{ field: 'body.kind', message: messages.ssoKindFixed }], 'sso_kind_fixed');
      }
      const same = body.issuer === before.issuer || body.issuer === `${before.issuer ?? ''}/`;
      const endpoints = same ? undefined : await discover(body.issuer, deps.fetcher);
      const changed = [
        ...(body.name === before.name ? [] : ['name']),
        ...(same ? [] : ['issuer']),
        ...(body.clientId === before.client_id ? [] : ['client_id']),
        ...(body.clientSecret === undefined ? [] : ['client_secret']),
        ...(sameList(body.mfa.amr, before.mfa_amr) ? [] : ['mfa_amr']),
        ...(sameList(body.mfa.acr, before.mfa_acr) ? [] : ['mfa_acr']),
      ];
      return inTenant(tenant, async (db) => {
        const updated = await db
          .updateTable('auth.sso_provider')
          .set({
            name: body.name,
            client_id: body.clientId,
            ...(body.clientSecret === undefined
              ? {}
              : sealed(tenant, providerId, body.clientSecret)),
            ...(endpoints === undefined
              ? {}
              : {
                  issuer: endpoints.issuer,
                  authorization_endpoint: endpoints.authorizationEndpoint,
                  token_endpoint: endpoints.tokenEndpoint,
                  jwks_uri: endpoints.jwksUri,
                  userinfo_endpoint: endpoints.userinfoEndpoint,
                }),
            mfa_amr: [...body.mfa.amr],
            mfa_acr: [...body.mfa.acr],
            updated_by: actor,
          })
          .where('id', '=', providerId)
          .where('kind', '=', 'oidc')
          .executeTakeFirst();
        if (updated.numUpdatedRows === 0n) throw notFound();
        return { value: await view(db, tenant, providerId), name: body.name, changed };
      });
    },

    remove: (tenant, providerId) =>
      inTenant(tenant, async (db) => {
        const gone = await db
          .deleteFrom('auth.sso_provider')
          .where('id', '=', providerId)
          .returning('name')
          .executeTakeFirst();
        if (gone === undefined) throw notFound();
        return { value: null, name: gone.name, changed: [] };
      }),

    async addDomain(tenant, actor, providerId, typed) {
      const domain = normaliseDomain(typed);
      if (domain === undefined) {
        throw refused([{ field: 'body.domain', message: messages.domainName }], 'sso_domain_name');
      }
      return inTenant(tenant, async (db) => {
        const provider = await db
          .selectFrom('auth.sso_provider')
          .select('name')
          .where('id', '=', providerId)
          .executeTakeFirst();
        if (provider === undefined) throw notFound();
        const token = newDnsToken();
        const row = await db
          .insertInto('auth.sso_domain')
          .values({
            tenant_id: tenant.id,
            provider_id: providerId,
            domain,
            dns_token: token,
            created_by: actor,
            updated_by: actor,
          })
          .onConflict((conflict) => conflict.columns(['tenant_id', 'domain']).doNothing())
          .returning(['id', 'domain', 'state', 'verified_at'])
          .executeTakeFirst();
        if (row === undefined) {
          throw refused(
            [{ field: 'body.domain', message: messages.ssoDomainTaken }],
            'sso_domain_taken',
          );
        }
        return {
          value: { ...domainView(row), dnsRecord: dnsRecord(domain, token) },
          name: domain,
          changed: [],
        };
      });
    },

    async verifyDomain(tenant, actor, providerId, domainId) {
      const claim = await inTenant(tenant, (db) =>
        db
          .selectFrom('auth.sso_domain')
          .select(['domain', 'dns_token', 'state'])
          .where('id', '=', domainId)
          .where('provider_id', '=', providerId)
          .executeTakeFirst(),
      );
      if (claim === undefined) throw notFound();
      if (claim.state !== 'verified') {
        const proof = await checkDnsProof(deps.lookupTxt, claim.domain, claim.dns_token);
        if (proof !== 'proven') {
          throw new ApiError(
            409,
            proof === 'not_found' ? messages.ssoDnsNotFound : messages.ssoDnsLookupFailed,
            { reason: `sso_dns_${proof}` },
          );
        }
      }
      try {
        return await inTenant(tenant, async (db) => {
          const row = await db
            .updateTable('auth.sso_domain')
            .set((eb) => ({
              state: 'verified',
              verified_at: eb.fn.coalesce('verified_at', eb.fn<Date>('now')),
              updated_by: actor,
            }))
            .where('id', '=', domainId)
            .where('provider_id', '=', providerId)
            .returning(['id', 'domain', 'state', 'verified_at'])
            .executeTakeFirst();
          if (row === undefined) throw notFound();
          return { value: domainView(row), name: row.domain, changed: ['state', 'verified_at'] };
        });
      } catch (error) {
        if ((error as { code?: unknown }).code === '23505') {
          throw new ApiError(409, messages.ssoDomainConflict, { reason: 'sso_domain_conflict' });
        }
        throw error;
      }
    },

    domainRecord: (tenant, providerId, domainId) =>
      inTenant(tenant, async (db) => {
        const row = await db
          .selectFrom('auth.sso_domain')
          .select(['id', 'domain', 'state', 'verified_at', 'dns_token'])
          .where('id', '=', domainId)
          .where('provider_id', '=', providerId)
          .executeTakeFirst();
        if (row === undefined) throw notFound();
        return { ...domainView(row), dnsRecord: dnsRecord(row.domain, row.dns_token) };
      }),

    removeDomain: (tenant, providerId, domainId) =>
      inTenant(tenant, async (db) => {
        const gone = await db
          .deleteFrom('auth.sso_domain')
          .where('id', '=', domainId)
          .where('provider_id', '=', providerId)
          .returning('domain')
          .executeTakeFirst();
        if (gone === undefined) throw notFound();
        return { value: null, name: gone.domain, changed: [] };
      }),
  };
}
