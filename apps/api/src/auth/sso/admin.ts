// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Setting up a tenant's single sign-on (ADR 0010, SSO), for the console's
// administration routes (platform/sso). Only the auth module reaches the
// auth schema, so the routes call these, which work as app_auth inside the
// tenant's own transaction; the routes check the permission and step-up
// first and record the audit events.
//
// An OIDC provider's discovery document is fetched once on save and its
// endpoints are checked (endpoints.ts). A SAML provider's address and
// certificates are checked on save, and nothing is fetched; one is refused
// with a field problem unless the operator has switched SAML on. A client
// secret or SAML signing key is sealed at rest (secrets.ts) and never
// answered. A domain is claimed with a random token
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
import {
  certificateFacts,
  checkSigningPair,
  discover,
  isAllowedEndpoint,
  refused,
} from './endpoints.ts';
import { samlAddressesFor } from './saml/addresses.ts';
import { readSamlMetadata, type SamlMetadata } from './saml/metadata.ts';
import { sealSecret, type SsoSecretKeys } from './secrets.ts';
import type { SsoTables } from './tables.ts';

export type SsoProvider = z.infer<typeof ssoProviderSchema>;
export type SsoProviderList = z.infer<typeof ssoProviderListSchema>;
export type SsoDomain = z.infer<typeof ssoDomainSchema>;
export type AddedDomain = z.infer<typeof addedDomainSchema>;
type AddProvider = z.infer<typeof addProviderSchema>;
type ChangeProvider = z.infer<typeof changeProviderSchema>;
type SamlSettings = Extract<ChangeProvider, { kind: 'saml' }>;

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
  /** What each changed column said before and says now, save for those that hold a secret. */
  readonly values?: Readonly<Record<string, { readonly before: unknown; readonly after: unknown }>>;
}

export interface SsoAdmin {
  list(tenant: SsoTenant): Promise<SsoProviderList>;
  read(tenant: SsoTenant, providerId: string): Promise<SsoProvider>;
  /** When a provider last changed, or null where there is none (ADR 0089). */
  lastChange(tenantId: TenantId, providerId: string): Promise<Date | null>;
  /** What a pasted SAML metadata document says, or a problem naming what is wrong with it. */
  readMetadata(document: string): SamlMetadata;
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

/** The changed columns that `after` names, which are never ones that hold a secret. */
function valuesOf(
  changed: readonly string[],
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
) {
  return Object.fromEntries(
    changed
      .filter((column) => Object.hasOwn(after, column))
      .map((column) => [column, { before: before[column], after: after[column] }] as const),
  );
}

export interface SsoAdminDependencies {
  /** The auth database, as app_auth. */
  readonly auth: Kysely<unknown>;
  readonly keys: SsoSecretKeys;
  /** The console's address, with its path prefix on a single host. */
  readonly consoleBase: string;
  /** Whether the operator has switched SAML on (settings.ts). */
  readonly saml: boolean;
  /** Tests give a stand-in; the global fetch, through the checked dispatcher, otherwise. */
  readonly fetcher?: typeof fetch;
  readonly lookupTxt: TxtLookup;
}

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

const samlOff = () =>
  refused([{ field: 'body.kind', message: messages.ssoSamlOff }], 'sso_saml_off');

const kindFixed = () =>
  refused([{ field: 'body.kind', message: messages.ssoKindFixed }], 'sso_kind_fixed');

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
  'certificates',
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
    return {
      ...base,
      kind: 'saml',
      entityId: row.entity_id ?? '',
      ssoUrl: row.sso_url ?? '',
      certificates: certificateFacts(row.certificates ?? []),
      mfaContexts: row.mfa_contexts ?? [],
      sp: {
        ...samlAddressesFor(deps.consoleBase, tenant.slug, row.id),
        signs: row.sp_certificate !== null,
      },
    };
  }

  const seal = (
    tenant: SsoTenant,
    providerId: string,
    column: 'client_secret' | 'sp_private_key',
    secret: string,
  ) => {
    const { sealed, keyVersion } = sealSecret(
      deps.keys,
      { column, providerId, tenantId: tenant.id },
      secret,
    );
    return { sealed, key_version: keyVersion };
  };
  const sealedClientSecret = (tenant: SsoTenant, providerId: string, secret: string) => {
    const { sealed, key_version } = seal(tenant, providerId, 'client_secret', secret);
    return { client_secret: sealed, key_version };
  };

  /** Check a SAML provider's address, certificates and signing pair before any of them is kept. */
  function checkSaml(body: SamlSettings): void {
    if (!deps.saml) throw samlOff();
    if (!isAllowedEndpoint(body.ssoUrl)) {
      throw refused([{ field: 'body.ssoUrl', message: messages.httpsAddress }], 'sso_endpoint');
    }
    certificateFacts(body.certificates);
    if (body.spSigning !== undefined && body.spSigning !== null) {
      certificateFacts([body.spSigning.certificate], () => 'body.spSigning.certificate');
      checkSigningPair(body.spSigning.privateKey, body.spSigning.certificate);
    }
  }

  /** The columns a signing pair fills, those that clear one, or none to leave it as it is. */
  function signingColumns(tenant: SsoTenant, providerId: string, pair: SamlSettings['spSigning']) {
    if (pair === undefined) return {};
    if (pair === null) return { sp_certificate: null, sp_private_key: null, key_version: null };
    const { sealed, key_version } = seal(tenant, providerId, 'sp_private_key', pair.privateKey);
    return { sp_certificate: pair.certificate, sp_private_key: sealed, key_version };
  }

  async function changeSaml(
    tenant: SsoTenant,
    actor: string,
    providerId: string,
    body: SamlSettings,
  ): Promise<SsoChange<SsoProvider>> {
    checkSaml(body);
    return inTenant(tenant, async (db) => {
      const before = await db
        .selectFrom('auth.sso_provider')
        .select([
          'kind',
          'name',
          'entity_id',
          'sso_url',
          'certificates',
          'mfa_contexts',
          'sp_certificate',
        ])
        .where('id', '=', providerId)
        .forUpdate()
        .executeTakeFirst();
      if (before === undefined) throw notFound();
      if (before.kind !== 'saml') throw kindFixed();
      const signing =
        body.spSigning === undefined || (body.spSigning === null && before.sp_certificate === null);
      const changed = [
        ...(body.name === before.name ? [] : ['name']),
        ...(body.entityId === before.entity_id ? [] : ['entity_id']),
        ...(body.ssoUrl === before.sso_url ? [] : ['sso_url']),
        ...(sameList(body.certificates, before.certificates) ? [] : ['certificates']),
        ...(sameList(body.mfaContexts, before.mfa_contexts) ? [] : ['mfa_contexts']),
        ...(signing ? [] : ['sp_certificate']),
      ];
      await db
        .updateTable('auth.sso_provider')
        .set({
          name: body.name,
          entity_id: body.entityId,
          sso_url: body.ssoUrl,
          certificates: [...body.certificates],
          mfa_contexts: [...body.mfaContexts],
          ...signingColumns(tenant, providerId, body.spSigning),
          updated_by: actor,
        })
        .where('id', '=', providerId)
        .execute();
      return {
        value: await view(db, tenant, providerId),
        name: body.name,
        changed,
        values: valuesOf(changed, before, {
          name: body.name,
          entity_id: body.entityId,
          sso_url: body.ssoUrl,
          certificates: [...body.certificates],
          mfa_contexts: [...body.mfaContexts],
        }),
      };
    });
  }

  async function addSaml(
    tenant: SsoTenant,
    actor: string,
    body: SamlSettings,
  ): Promise<SsoChange<SsoProvider>> {
    checkSaml(body);
    const id = randomUUID();
    return inTenant(tenant, async (db) => {
      await db
        .insertInto('auth.sso_provider')
        .values({
          tenant_id: tenant.id,
          id,
          kind: 'saml',
          name: body.name,
          entity_id: body.entityId,
          sso_url: body.ssoUrl,
          certificates: [...body.certificates],
          mfa_contexts: [...body.mfaContexts],
          ...signingColumns(tenant, id, body.spSigning),
          created_by: actor,
          updated_by: actor,
        })
        .execute();
      return {
        value: await view(db, tenant, id),
        name: body.name,
        changed: [
          'name',
          'entity_id',
          'sso_url',
          'certificates',
          'mfa_contexts',
          ...(body.spSigning === undefined || body.spSigning === null ? [] : ['sp_certificate']),
        ],
      };
    });
  }

  return {
    list: (tenant) =>
      inTenant(tenant, async (db) => ({
        saml: deps.saml,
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

    readMetadata(document) {
      if (!deps.saml) throw samlOff();
      return readSamlMetadata(document);
    },

    read: (tenant, providerId) => inTenant(tenant, (db) => view(db, tenant, providerId)),

    lastChange: (tenantId, providerId) =>
      withTenant(deps.auth, tenantId, async (trx) => {
        const row = await asSso(trx)
          .selectFrom('auth.sso_provider')
          .select('updated_at')
          .where('id', '=', providerId)
          .executeTakeFirst();
        return row?.updated_at ?? null;
      }),

    async add(tenant, actor, body) {
      if (body.kind === 'saml') return addSaml(tenant, actor, body);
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
            ...sealedClientSecret(tenant, id, body.clientSecret),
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
      if (body.kind === 'saml') return changeSaml(tenant, actor, providerId, body);
      const before = await inTenant(tenant, (db) =>
        db
          .selectFrom('auth.sso_provider')
          .select(['kind', 'name', 'issuer', 'client_id', 'mfa_amr', 'mfa_acr'])
          .where('id', '=', providerId)
          .executeTakeFirst(),
      );
      if (before === undefined) throw notFound();
      if (before.kind !== 'oidc') throw kindFixed();
      const sameIssuer = body.issuer === before.issuer || body.issuer === `${before.issuer ?? ''}/`;
      const endpoints = sameIssuer ? undefined : await discover(body.issuer, deps.fetcher);
      const changed = [
        ...(body.name === before.name ? [] : ['name']),
        ...(sameIssuer ? [] : ['issuer']),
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
              : sealedClientSecret(tenant, providerId, body.clientSecret)),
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
        return {
          value: await view(db, tenant, providerId),
          name: body.name,
          changed,
          values: valuesOf(changed, before, {
            name: body.name,
            issuer: endpoints?.issuer ?? before.issuer,
            client_id: body.clientId,
            mfa_amr: [...body.mfa.amr],
            mfa_acr: [...body.mfa.acr],
          }),
        };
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
