// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signing in to the console through a funder's own identity provider
// (ADR 0010, SSO), such as Microsoft Entra ID or Google. The start finds the
// provider by a verified domain of the typed address, keeps the flow's state
// and sets the browser cookie (flow.ts), and answers the provider's address.
// A SAML provider's flow and routes are in saml/; the rest here is OIDC.
// The callback takes the state once, with that cookie, checks it names the
// URL's tenant and provider, swaps the code for tokens with PKCE, checks the
// ID token (id-token.ts) and its email against the provider's verified
// domains, finds the person, and issues a console session.
//
// Who the answer names, and what they are given, is finish.ts.
//
// A portal request starts nothing: single sign-on is for staff.
//
// A step-up starts from a complete console session whose person has an
// identity at one of the tenant's providers, with the code from their
// authenticator app if they have one (step-up.ts). The provider must ask
// again (`prompt=login`, `max_age=0`) and its `auth_time` must be recent.
// The state names the session, by its token's hash, for finish.ts to replace.

import { withTenant, type TenantId, type Transaction } from '@pixel-scientists/db';
import { completeOidc, startSso, startSsoStepUp } from '@pixel-scientists/domain/auth';

import { signInTenant } from '../../../../../packages/db/src/sign-in-tenant.ts';
import { ApiError } from '../../problems.ts';
import { route, type Route } from '../../routes/register.ts';
import { plainAddress } from '../limits.ts';
import { sessionOf, type RouteDependencies } from '../routes.ts';
import { detailsOf } from '../sessions.ts';
import { appOf } from '../sign-up.ts';
import { codeForSsoStepUp } from '../step-up.ts';
import type { TotpKey } from '../totp.ts';
import type { TenantTables } from '../tables.ts';
import { redirectUriFor } from './admin.ts';
import { verifyIdToken, IdTokenRefused } from './oidc/id-token.ts';
import type { JwksCache } from './oidc/jwks.ts';
import {
  authorizationUrl,
  browserCookie,
  newFlow,
  readBrowser,
  saveState,
  takeState,
} from './oidc/flow.ts';
import { providerAssertedMfa } from './oidc/mfa.ts';
import {
  asSso,
  completeSignIn,
  domainOf,
  refuseSignIn,
  SignInRefused,
  STEP_UP_AUTH_AGE,
  type Begun,
  type Finish,
  type Sso,
  type SsoStart,
} from './finish.ts';
import { beginSaml, samlRoutes } from './saml/routes.ts';
import { openSecret, type SsoSecretKeys } from './secrets.ts';

const TOKEN_TIMEOUT_MS = 10_000;
const TOKEN_MAX_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Google signs in every Google account under one issuer, so an address is
 * not enough: a personal account made with a work address would pass. Only
 * an account of a Workspace whose `hd` domain the funder verified counts.
 */
const GOOGLE_ISSUER = 'https://accounts.google.com';

/** Entra ID's optional `xms_edov` claim, when it says the email's domain is not verified. */
const domainUnverified = (value: unknown): boolean =>
  value === false || value === 0 || value === 'false' || value === '0';

export interface SsoRouteDependencies extends RouteDependencies {
  readonly keys: SsoSecretKeys;
  readonly jwks: JwksCache;
  /** Tests give a stand-in; the global fetch, through the checked dispatcher, otherwise. */
  readonly fetcher?: typeof fetch;
  readonly totpKey: () => Promise<TotpKey>;
}

interface Provider {
  readonly id: string;
  readonly issuer: string;
  readonly client_id: string;
  readonly client_secret: Buffer;
  readonly key_version: number;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly jwks_uri: string;
  readonly mfa_amr: string[];
  readonly mfa_acr: string[];
}

async function providerFor(db: Sso, providerId: string): Promise<Provider | undefined> {
  const row = await db
    .selectFrom('auth.sso_provider')
    .select([
      'id',
      'issuer',
      'client_id',
      'client_secret',
      'key_version',
      'authorization_endpoint',
      'token_endpoint',
      'jwks_uri',
      'mfa_amr',
      'mfa_acr',
    ])
    .where('id', '=', providerId)
    .where('kind', '=', 'oidc')
    .executeTakeFirst();
  if (
    row === undefined ||
    row.issuer === null ||
    row.client_id === null ||
    row.client_secret === null ||
    row.key_version === null ||
    row.authorization_endpoint === null ||
    row.token_endpoint === null ||
    row.jwks_uri === null
  ) {
    return undefined;
  }
  return {
    id: row.id,
    issuer: row.issuer,
    client_id: row.client_id,
    client_secret: row.client_secret,
    key_version: row.key_version,
    authorization_endpoint: row.authorization_endpoint,
    token_endpoint: row.token_endpoint,
    jwks_uri: row.jwks_uri,
    mfa_amr: row.mfa_amr ?? [],
    mfa_acr: row.mfa_acr ?? [],
  };
}

/** Swap the code for tokens at the provider's stored token endpoint, and return the ID token. */
async function exchange(
  deps: SsoRouteDependencies,
  provider: Provider,
  tenant: TenantId,
  redirectUri: string,
  code: string,
  verifier: string,
): Promise<string> {
  const secret = openSecret(
    deps.keys,
    { column: 'client_secret', providerId: provider.id, tenantId: tenant },
    provider.client_secret,
    provider.key_version,
  );
  let text: string;
  try {
    const response = await (deps.fetcher ?? fetch)(provider.token_endpoint, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: provider.client_id,
        client_secret: secret,
        code_verifier: verifier,
      }).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    text = await response.text();
    if (!response.ok) throw new SignInRefused('provider_refused', 'token_endpoint_refused');
  } catch (error) {
    if (error instanceof SignInRefused) throw error;
    throw new SignInRefused('provider_refused', 'token_endpoint_unreachable');
  }
  if (Buffer.byteLength(text, 'utf8') > TOKEN_MAX_BYTES) {
    throw new SignInRefused('token_refused', 'token_response_too_large');
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new SignInRefused('token_refused', 'token_response_malformed');
  }
  const idToken = (body as { id_token?: unknown } | null)?.id_token;
  if (typeof idToken !== 'string') throw new SignInRefused('token_refused', 'id_token_missing');
  return idToken;
}

export function ssoRoutes(deps: SsoRouteDependencies): Route[] {
  const consoleBase = `${deps.settings.origins.console}${deps.settings.consolePathPrefix ?? ''}`;
  /** SAML waits for the operator's switch (settings.ts). */
  const served = deps.settings.saml ? (['oidc', 'saml'] as const) : (['oidc'] as const);

  /** Keep a flow's state and answer where it goes, or undefined for a provider that is gone. */
  async function begin(trx: Transaction<unknown>, start: SsoStart): Promise<Begun | undefined> {
    const saml = await beginSaml({ ...deps, consoleBase }, trx, start);
    if (saml !== undefined) return saml;
    const provider = await providerFor(asSso(trx), start.providerId);
    if (provider === undefined) return undefined;
    const flow = newFlow();
    await saveState(trx, flow, {
      tenantId: start.tenant,
      providerId: provider.id,
      ...(start.stepUp === undefined ? {} : { stepUp: start.stepUp }),
    });
    return {
      browser: flow.browser,
      url: authorizationUrl({
        endpoint: provider.authorization_endpoint,
        clientId: provider.client_id,
        redirectUri: redirectUriFor(consoleBase, start.slug, provider.id),
        flow,
        stepUp: start.stepUp !== undefined,
      }),
    };
  }

  function started(requestId: string, begun: Begun | undefined): { url: string | null } {
    if (begun === undefined) return { url: null };
    deps.setHeader(requestId, 'set-cookie', browserCookie(begun.browser));
    return { url: begun.url };
  }

  return [
    ...samlRoutes({ ...deps, consoleBase }),

    route(startSso, async ({ context, input }) => {
      const { slug } = input.params;
      if (appOf(context) !== 'console') return { url: null };
      const tenant = await signInTenant(deps.auth, slug);
      if (tenant === undefined) throw new ApiError(404, undefined, { reason: 'unknown_tenant' });
      const domain = domainOf(input.body.email);
      if (domain === undefined) return { url: null };
      const begun = await withTenant(deps.auth, tenant, async (trx) => {
        const found = await asSso(trx)
          .selectFrom('auth.sso_domain as d')
          .innerJoin('auth.sso_provider as p', 'p.id', 'd.provider_id')
          .select(['p.id'])
          .where('d.domain', '=', domain)
          .where('d.state', '=', 'verified')
          .where('p.kind', 'in', served)
          .executeTakeFirst();
        return found && begin(trx, { tenant, slug, providerId: found.id });
      });
      return started(context.requestId, begun);
    }),

    route(startSsoStepUp, async ({ context, input }) => {
      const session = sessionOf(context);
      if (session.app !== 'console' || session.agent !== undefined || session.client !== undefined)
        return { url: null };
      const { userId, tenant } = session;
      const providerId = await withTenant(deps.auth, tenant, async (trx) => {
        const db = asSso(trx);
        const linked = await db
          .selectFrom('auth.account')
          .select('provider_id')
          .where('user_id', '=', userId)
          .execute();
        const ids = linked.map((row) => row.provider_id).filter((id) => UUID.test(id));
        if (ids.length === 0) return undefined;
        const provider = await db
          .selectFrom('auth.sso_provider')
          .select('id')
          .where('id', 'in', ids)
          .where('kind', 'in', served)
          .orderBy('id')
          .executeTakeFirst();
        return provider?.id;
      });
      if (providerId === undefined) return { url: null };
      const found = await withTenant(deps.api, tenant, async (tx) =>
        tx
          .$extendTables<TenantTables>()
          .selectFrom('app.tenant')
          .select('slug')
          .where('id', '=', tenant)
          .executeTakeFirst(),
      );
      if (found === undefined) return { url: null };

      await codeForSsoStepUp(deps, context, input.body.code, deps.totpKey);
      const stepUp = { userId, session: detailsOf(session).tokenHash.toString('base64url') };
      const begun = await withTenant(deps.auth, tenant, (trx) =>
        begin(trx, { tenant, slug: found.slug, providerId, stepUp }),
      );
      return started(context.requestId, begun);
    }),

    route(completeOidc, async ({ context, input }) => {
      const { requestId } = context;
      const { slug, providerId } = input.params;
      const { query } = input;
      const client = deps.client(requestId);
      const tenant = appOf(context) === 'console' ? await signInTenant(deps.auth, slug) : undefined;
      if (tenant === undefined) throw new ApiError(404, undefined, { reason: 'unknown_tenant' });

      const at: Finish = {
        requestId,
        tenant,
        slug,
        ip: plainAddress(client.ip),
        userAgent: client.userAgent,
      };
      try {
        const browser = readBrowser(client.cookie);
        if (browser === undefined) throw new SignInRefused('expired', 'browser_cookie_missing');
        const taken = await deps.auth
          .transaction()
          .execute((trx) => takeState(trx, query.state, browser));
        if (!taken.found) throw new SignInRefused('expired', 'state_unknown');
        if (taken.expired) throw new SignInRefused('expired');
        const { record } = taken;
        const { stepUp } = record;
        if (record.tenantId !== tenant || record.providerId !== providerId) {
          throw new SignInRefused('refused', 'state_mismatch');
        }
        if (query.error !== undefined || query.code === undefined) {
          throw new SignInRefused('provider_refused', 'provider_error');
        }

        const provider = await withTenant(deps.auth, tenant, (trx) =>
          providerFor(asSso(trx), providerId),
        );
        if (provider === undefined) throw new SignInRefused('refused', 'provider_gone');
        // RFC 9207: a provider that names itself must name itself rightly.
        if (query.iss !== undefined && query.iss !== provider.issuer) {
          throw new SignInRefused('refused', 'issuer_mismatch');
        }

        const idToken = await exchange(
          deps,
          provider,
          tenant,
          redirectUriFor(consoleBase, slug, providerId),
          query.code,
          record.verifier,
        );
        const claims = await verifyIdToken(
          idToken,
          {
            issuer: provider.issuer,
            clientId: provider.client_id,
            nonce: record.nonce,
            ...(stepUp === undefined ? {} : { maxAuthAge: STEP_UP_AUTH_AGE }),
          },
          deps.jwks.lookup(provider.id, provider.jwks_uri),
        ).catch((error: unknown) => {
          if (error instanceof IdTokenRefused)
            throw new SignInRefused('token_refused', error.reason);
          throw error;
        });

        const email = claims.email?.trim().toLowerCase();
        if (email === undefined || email === '' || claims.email_verified === false) {
          throw new SignInRefused('email_missing');
        }
        if (domainUnverified(claims.xms_edov)) {
          throw new SignInRefused('email_missing', 'email_domain_unverified');
        }
        const asserted = providerAssertedMfa(claims, {
          amr: provider.mfa_amr,
          acr: provider.mfa_acr,
        });
        await completeSignIn(deps, at, {
          providerId: provider.id,
          subject: claims.sub,
          email,
          asserted,
          ...(provider.issuer === GOOGLE_ISSUER
            ? { workspace: claims.hd?.toLowerCase() ?? '' }
            : {}),
          ...(stepUp === undefined ? {} : { stepUp }),
        });
        return undefined;
      } catch (error) {
        if (!(error instanceof SignInRefused)) throw error;
        await refuseSignIn(deps, at, error);
        return undefined;
      }
    }),
  ];
}
