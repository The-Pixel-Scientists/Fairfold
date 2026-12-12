// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signing in to the console through a funder's own OIDC provider (ADR 0010,
// SSO), such as Microsoft Entra ID or Google. The start finds the provider
// by a verified domain of the typed address, keeps the flow's state and
// sets the browser cookie (flow.ts), and answers the provider's address.
// The callback takes the state once, with that cookie, checks it names the
// URL's tenant and provider, swaps the code for tokens with PKCE, checks the
// ID token (id-token.ts) and its email against the provider's verified
// domains, finds the person, and issues a console session. The session
// waits for local MFA unless the provider asserted it (mfa.ts).
//
// Only people the funder has let in sign in: an SSO identity already
// linked, an account with the same address, or an address with a pending
// invitation to the funder, for whom an account is made. Anyone else is
// refused, and nothing is made for them.
//
// Every refusal of the callback ends on the console's failure page with a
// reason code, never the provider's own words, and records sign_in_failed.
// A portal request starts nothing: single sign-on is for staff.
//
// A step-up starts from a complete console session whose person has an
// identity at one of the tenant's providers, with the code from their
// authenticator app if they have one (step-up.ts). The provider must ask
// again (`prompt=login`, `max_age=0`) and its `auth_time` must be recent.
// The callback then takes the place of the password: the identity must be
// the session's own, and the session, named in the state by its token's
// hash, is replaced by one re-authenticated now. It makes and links nothing.

import { withTenant, type TenantId, type Transaction } from '@pixel-scientists/db';
import { completeOidc, startSso, startSsoStepUp } from '@pixel-scientists/domain/auth';

import { signInTenant } from '../../../../../packages/db/src/sign-in-tenant.ts';
import { ApiError } from '../../problems.ts';
import { route, type Route } from '../../routes/register.ts';
import { factorsOf } from '../authenticators/guard.ts';
import { sessionCookie } from '../cookies.ts';
import { copyAuthEvent, recordAuthEvent } from '../events.ts';
import { plainAddress } from '../limits.ts';
import { sessionOf, type RouteDependencies } from '../routes.ts';
import { detailsOf, issueSession, lockSession, rotateSession } from '../sessions.ts';
import { appOf, tenantBase } from '../sign-up.ts';
import { codeForSsoStepUp } from '../step-up.ts';
import type { TotpKey } from '../totp.ts';
import type { AuthTables, TenantTables } from '../tables.ts';
import { redirectUriFor } from './admin.ts';
import { verifyIdToken, IdTokenRefused } from './oidc/id-token.ts';
import type { JwksCache } from './oidc/jwks.ts';
import {
  authorizationUrl,
  browserCookie,
  clearedBrowserCookie,
  newFlow,
  readBrowser,
  saveState,
  takeState,
} from './oidc/flow.ts';
import { providerAssertedMfa, ssoMfaState } from './oidc/mfa.ts';
import { openSecret, type SsoSecretKeys } from './secrets.ts';
import type { SsoTables } from './tables.ts';

const TOKEN_TIMEOUT_MS = 10_000;
const TOKEN_MAX_BYTES = 64 * 1024;
/** How long ago the provider may have asked for a step-up's sign-in, in seconds. */
const STEP_UP_AUTH_AGE = 300;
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

/** The console page a completed step-up lands on, which goes back to where the person was. */
export const STEP_UP_DONE_PATH = '/sign-in/sso/confirmed';

export interface SsoRouteDependencies extends RouteDependencies {
  readonly keys: SsoSecretKeys;
  readonly jwks: JwksCache;
  /** Tests give a stand-in; the global fetch, through the checked dispatcher, otherwise. */
  readonly fetcher?: typeof fetch;
  readonly totpKey: () => Promise<TotpKey>;
}

/** Why a sign-in was refused, as the console's failure page and the auth event name it. */
type Refusal =
  | 'expired'
  | 'refused'
  | 'provider_refused'
  | 'token_refused'
  | 'email_missing'
  | 'foreign_domain'
  | 'not_invited'
  | 'not_active'
  | 'not_you';

class SignInRefused extends Error {
  readonly reason: Refusal;
  /** The detail kept in the auth event, which may be more exact than the reason. */
  readonly code: string;
  readonly userId: string | undefined;

  constructor(reason: Refusal, code: string = reason, userId?: string) {
    super(`Single sign-on was refused: ${code}.`);
    this.reason = reason;
    this.code = code;
    this.userId = userId;
  }
}

type SsoAuthTables = SsoTables & Omit<AuthTables, 'auth.account'>;
type Sso = Transaction<SsoAuthTables>;
const asSso = (trx: Transaction<unknown>): Sso => trx.$extendTables<SsoAuthTables>();

/** The domain of an address, in lower case, or undefined for anything without one. */
function domainOf(email: string): string | undefined {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return undefined;
  return email.slice(at + 1).toLowerCase();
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

/** Whether `domain` is verified for the provider, in the current tenant. */
async function verifiedFor(db: Sso, providerId: string, domain: string): Promise<boolean> {
  const row = await db
    .selectFrom('auth.sso_domain')
    .select('id')
    .where('provider_id', '=', providerId)
    .where('domain', '=', domain)
    .where('state', '=', 'verified')
    .executeTakeFirst();
  return row !== undefined;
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

/** Whether the person is a member of the tenant, or has an invitation waiting there. */
async function letIn(
  deps: SsoRouteDependencies,
  tenant: TenantId,
  userId: string,
  email: string,
): Promise<boolean> {
  return withTenant(deps.api, tenant, async (tx) => {
    const db = tx.$extendTables<TenantTables>();
    const member = await db
      .selectFrom('app.membership')
      .select('id')
      .where('user_id', '=', userId)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (member !== undefined) return true;
    const invited = await db
      .selectFrom('app.invitation')
      .select('id')
      .where('email', '=', email)
      .where('status', '=', 'pending')
      .where((eb) => eb('expires_at', '>', eb.fn<Date>('now')))
      .executeTakeFirst();
    return invited !== undefined;
  });
}

/**
 * The person the identity belongs to, linking it or making an account where
 * the rules above allow. As app_auth in the tenant's own transaction.
 */
async function personFor(
  deps: SsoRouteDependencies,
  db: Sso,
  tenant: TenantId,
  providerId: string,
  subject: string,
  email: string,
): Promise<string> {
  const linked = await db
    .selectFrom('auth.account')
    .select('user_id')
    .where('provider_id', '=', providerId)
    .where('account_id', '=', subject)
    .executeTakeFirst();
  if (linked !== undefined) return linked.user_id;

  let userId = (
    await db.selectFrom('auth.user').select('id').where('email', '=', email).executeTakeFirst()
  )?.id;
  if (userId === undefined) {
    const invited = await withTenant(deps.api, tenant, (tx) =>
      tx
        .$extendTables<TenantTables>()
        .selectFrom('app.invitation')
        .select('id')
        .where('email', '=', email)
        .where('status', '=', 'pending')
        .where((eb) => eb('expires_at', '>', eb.fn<Date>('now')))
        .executeTakeFirst(),
    );
    if (invited === undefined) throw new SignInRefused('not_invited');
    userId = (
      await db
        .insertInto('auth.user')
        .values({ email, email_verified: true })
        .onConflict((conflict) => conflict.column('email').doNothing())
        .returning('id')
        .executeTakeFirst()
    )?.id;
    if (userId === undefined) throw new SignInRefused('refused', 'account_race');
  } else if (!(await letIn(deps, tenant, userId, email))) {
    // Link nothing to an account the funder has not let in.
    throw new SignInRefused('not_invited', 'not_invited', userId);
  }
  // The trigger sets the tenant, provider and issuer from the provider in this tenant.
  await db
    .insertInto('auth.account')
    .values({ user_id: userId, account_id: subject, provider_id: providerId })
    .execute();
  return userId;
}

export function ssoRoutes(deps: SsoRouteDependencies): Route[] {
  const consoleBase = `${deps.settings.origins.console}${deps.settings.consolePathPrefix ?? ''}`;

  return [
    route(startSso, async ({ context, input }) => {
      const { slug } = input.params;
      if (appOf(context) !== 'console') return { url: null };
      const tenant = await signInTenant(deps.auth, slug);
      if (tenant === undefined) throw new ApiError(404, undefined, { reason: 'unknown_tenant' });
      const domain = domainOf(input.body.email);
      if (domain === undefined) return { url: null };
      const flow = newFlow();
      const url = await withTenant(deps.auth, tenant, async (trx) => {
        const db = asSso(trx);
        const found = await db
          .selectFrom('auth.sso_domain as d')
          .innerJoin('auth.sso_provider as p', 'p.id', 'd.provider_id')
          .select(['p.id', 'p.client_id', 'p.authorization_endpoint'])
          .where('d.domain', '=', domain)
          .where('d.state', '=', 'verified')
          .where('p.kind', '=', 'oidc')
          .executeTakeFirst();
        if (
          found === undefined ||
          found.client_id === null ||
          found.authorization_endpoint === null
        ) {
          return null;
        }
        await saveState(trx, flow, { tenantId: tenant, providerId: found.id });
        return authorizationUrl({
          endpoint: found.authorization_endpoint,
          clientId: found.client_id,
          redirectUri: redirectUriFor(consoleBase, slug, found.id),
          flow,
          stepUp: false,
        });
      });
      if (url !== null)
        deps.setHeader(context.requestId, 'set-cookie', browserCookie(flow.browser));
      return { url };
    }),

    route(startSsoStepUp, async ({ context, input }) => {
      const session = sessionOf(context);
      if (session.app !== 'console' || session.agent !== undefined || session.client !== undefined)
        return { url: null };
      const { userId, tenant } = session;
      const found = await withTenant(deps.auth, tenant, async (trx) => {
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
          .select(['id', 'client_id', 'authorization_endpoint'])
          .where('id', 'in', ids)
          .where('kind', '=', 'oidc')
          .orderBy('id')
          .executeTakeFirst();
        if (
          provider === undefined ||
          provider.client_id === null ||
          provider.authorization_endpoint === null
        ) {
          return undefined;
        }
        return {
          id: provider.id,
          clientId: provider.client_id,
          endpoint: provider.authorization_endpoint,
        };
      });
      if (found === undefined) return { url: null };
      const slug = await withTenant(deps.api, tenant, async (tx) =>
        tx
          .$extendTables<TenantTables>()
          .selectFrom('app.tenant')
          .select('slug')
          .where('id', '=', tenant)
          .executeTakeFirst(),
      );
      if (slug === undefined) return { url: null };

      await codeForSsoStepUp(deps, context, input.body.code, deps.totpKey);
      const flow = newFlow();
      await deps.auth.transaction().execute((trx) =>
        saveState(trx, flow, {
          tenantId: tenant,
          providerId: found.id,
          stepUp: { userId, session: detailsOf(session).tokenHash.toString('base64url') },
        }),
      );
      deps.setHeader(context.requestId, 'set-cookie', browserCookie(flow.browser));
      return {
        url: authorizationUrl({
          endpoint: found.endpoint,
          clientId: found.clientId,
          redirectUri: redirectUriFor(consoleBase, slug.slug, found.id),
          flow,
          stepUp: true,
        }),
      };
    }),

    route(completeOidc, async ({ context, input }) => {
      const { requestId } = context;
      const { slug, providerId } = input.params;
      const { query } = input;
      const client = deps.client(requestId);
      const ip = plainAddress(client.ip);
      const pages = tenantBase(deps, 'console', slug);
      const go = (to: string): void => {
        deps.setHeader(requestId, 'set-cookie', clearedBrowserCookie());
        deps.setHeader(requestId, 'location', to);
      };

      const tenant = appOf(context) === 'console' ? await signInTenant(deps.auth, slug) : undefined;
      if (tenant === undefined) throw new ApiError(404, undefined, { reason: 'unknown_tenant' });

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
        const domain = domainOf(email);
        const userId = await withTenant(deps.auth, tenant, async (trx) => {
          const db = asSso(trx);
          if (domain === undefined || !(await verifiedFor(db, provider.id, domain))) {
            throw new SignInRefused('foreign_domain');
          }
          if (provider.issuer === GOOGLE_ISSUER) {
            const workspace = claims.hd?.toLowerCase();
            if (workspace === undefined || !(await verifiedFor(db, provider.id, workspace))) {
              throw new SignInRefused('foreign_domain', 'google_workspace_missing');
            }
          }
          if (stepUp === undefined) {
            return personFor(deps, db, tenant, provider.id, claims.sub, email);
          }
          const linked = await db
            .selectFrom('auth.account')
            .select('user_id')
            .where('provider_id', '=', provider.id)
            .where('account_id', '=', claims.sub)
            .executeTakeFirst();
          if (linked?.user_id !== stepUp.userId) {
            throw new SignInRefused('not_you', 'step_up_other_person', stepUp.userId);
          }
          return stepUp.userId;
        });
        if (stepUp !== undefined) {
          const replaced = await deps.auth.transaction().execute(async (trx) => {
            const current = await lockSession(
              trx,
              userId,
              Buffer.from(stepUp.session, 'base64url'),
            );
            if (current?.app !== 'console' || current.active_tenant_id !== tenant) {
              return undefined;
            }
            const token = await rotateSession(trx, current, {
              reauthenticated: true,
              ip,
              ...(client.userAgent === undefined ? {} : { userAgent: client.userAgent }),
            });
            const event = await recordAuthEvent(trx, 'step_up_completed', {
              requestId,
              userId,
              tenant,
              ip,
              reason: 'sso',
            });
            return { token, event };
          });
          if (replaced === undefined) throw new SignInRefused('expired', 'session_gone', userId);
          await copyAuthEvent(deps, replaced.event, tenant);
          deps.setHeader(requestId, 'set-cookie', sessionCookie('console', replaced.token));
          go(`${pages}${STEP_UP_DONE_PATH}`);
          return undefined;
        }
        if (!(await letIn(deps, tenant, userId, email))) {
          throw new SignInRefused('not_invited', 'not_invited', userId);
        }

        const asserted = providerAssertedMfa(claims, {
          amr: provider.mfa_amr,
          acr: provider.mfa_acr,
        });
        const issued = await deps.auth.transaction().execute(async (trx) => {
          const factors = await factorsOf(trx, userId);
          let token: string;
          try {
            token = await issueSession(trx, {
              userId,
              app: 'console',
              tenantId: tenant,
              mfa: ssoMfaState(asserted, factors.length > 0),
              reauthenticated: true,
              ip,
              ...(client.userAgent === undefined ? {} : { userAgent: client.userAgent }),
              ssoTenantId: tenant,
            });
          } catch {
            throw new SignInRefused('not_active', 'not_active', userId);
          }
          const event = await recordAuthEvent(trx, 'sign_in_succeeded', {
            requestId,
            userId,
            tenant,
            ip,
            reason: asserted ? 'sso_mfa' : 'sso',
          });
          return { token, event };
        });
        await copyAuthEvent(deps, issued.event, tenant);
        deps.setHeader(requestId, 'set-cookie', sessionCookie('console', issued.token));
        go(`${pages}/sign-in/sso`);
        return undefined;
      } catch (error) {
        if (!(error instanceof SignInRefused)) throw error;
        await deps.auth.transaction().execute((trx) =>
          recordAuthEvent(trx, 'sign_in_failed', {
            requestId,
            tenant,
            ip,
            reason: `sso_${error.code}`.slice(0, 64),
            ...(error.userId === undefined ? {} : { userId: error.userId }),
          }),
        );
        go(`${pages}/sign-in/sso/failed?reason=${error.reason}`);
        return undefined;
      }
    }),
  ];
}
