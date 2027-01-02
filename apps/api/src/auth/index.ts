// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The auth module (ADR 0007, ADR 0010): the only code that reaches the auth
// schema, as app_auth, and the only code that imports Better Auth.
// createAuth() gives buildApp() its plugin and readSession(), and gives the
// rest of the API revokeSessions(), createInvitation() and
// revokeSessionsForMembership().
//
// The plugin adds one hook before every route, on every request, whatever
// its path (the router decodes percent-escapes, so a raw path is no guide):
//
//   - a request whose host is not configured gets 404, except a read of a
//     probe or the OpenAPI document;
//   - a request other than GET or HEAD needs `Origin` to be the resolved
//     app's own origin, and a body only as application/json, or as
//     application/octet-stream on a route whose contract takes a raw upload
//     (ADR 0047). One exemption: a mail client's RFC 8058 one-click
//     unsubscribe (ADR 0033), a POST with no `Origin`, as a urlencoded or
//     multipart form, to exactly the portal's one-click route, whose signed token is its only authority.
//     And a second: an API client's token request (ADR 0044), a POST with
//     no `Origin`, as a urlencoded form, to exactly the client token route,
//     whose secret is its only authority. A browser always sends `Origin`
//     with a cross-site POST, so neither exemption opens a route to one.
//     The agent endpoint (ADR 0056) is the other way round: a POST to it
//     must come to the console's host with no `Origin` at all, as JSON. It
//     reads a bearer token and never a cookie, so a page has nothing to
//     ride on, and a request that names any origin is refused.
//     An API client's change or search (ADR 0066) is a third exemption: no
//     `Origin`, one of our own access tokens, JSON, and only a route whose
//     contract lets a client call it. Its cookies are never read either.
//     With SAML on, a provider's answer (ADR 0010) is a fourth: a form
//     posted by the browser from the provider's own site, so from any
//     `Origin`, to exactly the SAML ACS route on the console's host. Its
//     authority is the provider's signature on an answer to a request of
//     ours. The route reads no cookie and signs nobody in.
//
// CORS stays off: no route or hook sends an Access-Control-* header.

import {
  createDatabase,
  isDemoDatabase,
  type TenantId,
  type Transaction,
} from '@pixel-scientists/db';
import {
  apiBasePath,
  clientReach,
  isRawBody,
  rawUploadContentType,
  type RouteContract,
} from '@pixel-scientists/domain/api';
import type { App } from '@pixel-scientists/domain/platform';
import type { Invitation } from '@pixel-scientists/domain/platform/team';
import type { FastifyBaseLogger, FastifyPluginAsync, FastifyRequest } from 'fastify';

import type { Config } from '../config.ts';
import type { AuthModule } from '../context.ts';
import type { Sender } from '../email/sender.ts';
import { CLIENT_BEARER } from '../modules/connect-secrets.ts';
import { ApiError } from '../problems.ts';
import { isRegisteredFromContract, registerRoutes } from '../routes/register.ts';
import { setOldestAuditCopyProvider } from '../telemetry/index.ts';
import { oldestPendingCopy } from './audit-copy/oldest.ts';
import { authenticatorRoutes } from './authenticators/routes.ts';
import { backupCodeRoutes } from './backup-codes/routes.ts';
import { createBetterAuth } from './better-auth.ts';
import { demoRoutes } from './demo.ts';
import { calendarRoutes } from './calendar.ts';
import { clientTracker } from './clients.ts';
import { emailChangeRoutes } from './email-change/routes.ts';
import { copyAuthEvent, recordAuthEvent } from './events.ts';
import { appResolver, embedHostCheck } from './hosts.ts';
import { invitationRoutes } from './invitation-accept.ts';
import { createInvitation, type Inviter } from './invitations.ts';
import { identifierKeeper } from './limits.ts';
import { deviceKeys } from './limits/device-cookie.ts';
import { revokeDevices } from './limits/devices.ts';
import { revokeSessionsForMembership, type MembershipChange } from './memberships.ts';
import { passkeyRoutes } from './passkeys/routes.ts';
import { lookUpPassword, type BreachAnswer } from './password/range.ts';
import { recordBreachCheckSetting } from './password/setting.ts';
import { loadCommonPasswords } from './passwords.ts';
import { mfaRoutes } from './mfa.ts';
import { passwordChangeRoute } from './password-change/route.ts';
import { authRoutes, type RouteDependencies } from './routes.ts';
import { proofOf, revokeAll, sessionReader } from './sessions.ts';
import type { AuthSettings } from './settings.ts';
import { ssoAdmin, type SsoAdmin } from './sso/admin.ts';
import { systemTxtLookup, type TxtLookup } from './sso/domains.ts';
import { JwksCache, type FetchJson } from './sso/oidc/jwks.ts';
import { ssoRoutes } from './sso/routes.ts';
import { isSamlAcs, registerSamlTransport } from './sso/saml/transport.ts';
import { ssoSecretKeys } from './sso/secrets.ts';
import { stepUpRoutes } from './step-up.ts';
import { formatRoutes } from './formats.ts';
import { ownNameRoutes } from './own-name.ts';
import { switchTenantRoutes } from './switch-tenant.ts';
import type { AuthTables } from './tables.ts';

export { loadAuthSettings, type AuthSettings } from './settings.ts';
export { singleHostRewrite } from './hosts.ts';
export {
  createInvitation as createOperatorInvitation,
  revokeInvitation,
  revokeOperatorInvitations,
  type InvitationDependencies,
  type Inviter,
  mayInvite,
} from './invitations.ts';
export type { MembershipChange, RevokeReason } from './memberships.ts';
export type {
  AddedDomain,
  SsoAdmin,
  SsoChange,
  SsoDomain,
  SsoProvider,
  SsoProviderList,
  SsoTenant,
} from './sso/admin.ts';
export {
  revokeAllForUser,
  revokeOthersForUser,
  type RevokeContext,
  type Revoked,
} from './authenticators/revoke.ts';

export interface Auth extends AuthModule {
  /**
   * Revoke a user's live sessions, or those active in one tenant, and record
   * it. Revoking them all ("sign out everywhere") revokes the account's
   * device cookies too. Returns how many sessions.
   */
  revokeSessions(target: {
    readonly userId: string;
    readonly tenant?: TenantId;
    readonly requestId: string;
  }): Promise<number>;
  /** A member invites someone to the tenant of `trx`, a tenant transaction as app_api (invitations.ts). */
  createInvitation(
    trx: Transaction<unknown>,
    actor: Extract<Inviter, { kind: 'user' }>,
    input: { readonly email: string; readonly roles: readonly string[] },
  ): Promise<Invitation>;
  /** Setting up the funder's single sign-on, for the console's SSO routes (sso/admin.ts). */
  readonly sso: SsoAdmin;
  /** Revoke a member's sessions active in their tenant, in the change's transaction (memberships.ts). */
  revokeSessionsForMembership(trx: Transaction<unknown>, change: MembershipChange): Promise<number>;
  /**
   * Whether the account lost its access after `since`: it is no longer
   * active, its sessions were revoked everywhere or in `tenantId` for any
   * reason but a role change, or its password or MFA was reset (ADR 0010).
   * An agent's connection ends when this is true (ADR 0048, control 2).
   * It asks about the console unless `app` says the portal, where leaving
   * the team is no loss to somebody who applies there too (#1199).
   */
  accessLostSince(userId: string, tenantId: string, since: Date, app?: App): Promise<boolean>;
  /**
   * At start-up: record the breached-password check setting if it differs
   * from the last one recorded (password/setting.ts). True if it did.
   */
  recordBreachCheckSetting(): Promise<boolean>;
  /**
   * At start-up, with TPS_DEMO=1: whether the database carries the demo mark
   * (ADR 0051). The API does not start without it. True when TPS_DEMO is unset.
   */
  demoAllowed(): Promise<boolean>;
  /** Waits for work after responses, such as sign-up emails, then closes the module's database pools. */
  close(): Promise<void>;
}

export interface AuthDependencies {
  /** Where the database is, and app_api's password (config.ts). */
  readonly database: Config['database'];
  readonly log: FastifyBaseLogger;
  /** Sends the auth emails. Without one, each is logged as not sent. */
  readonly sender?: Sender;
  /** The common-password list. The bundled one (passwords.ts) if left out. */
  readonly commonPasswords?: ReadonlySet<string>;
  /** Tests only: a local fake in place of the breached-password service. */
  readonly lookUpPassword?: (password: string) => Promise<BreachAnswer>;
  /** Tests only: stand-ins for a single sign-on provider and for DNS. */
  readonly sso?: {
    readonly fetcher?: typeof fetch;
    readonly keysFetcher?: FetchJson;
    readonly lookupTxt?: TxtLookup;
  };
}

const READS = new Set(['GET', 'HEAD']);
const JSON_TYPE = /^application\/json\s*(?:;|$)/i;

/** Routes any host may read, by the pattern the router matched: the probes and OpenAPI. */
const ANY_HOST = new Set(['/health', '/health/ready', '/openapi.json']);

/** Whether the matched route's contract takes a file's bytes as its body (ADR 0047). */
function takesRawUpload(request: FastifyRequest): boolean {
  const { config } = request.routeOptions;
  return (
    isRegisteredFromContract({ config }) &&
    'contract' in config &&
    isRawBody((config.contract as RouteContract).body)
  );
}

const mediaType = (type: string): string => (type.split(';', 1)[0] ?? '').trim().toLowerCase();

/** Every route the embed host may reach starts with this (ADR 0035). */
const EMBED_ROUTES = `${apiBasePath}/public/tenants/:slug`;
const ONE_CLICK_URL = `${apiBasePath}/public/unsubscribe`;
const ONE_CLICK_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data']);

/**
 * Whether the request is a mail client's one-click unsubscribe (RFC 8058): a
 * POST with no `Origin`, as a urlencoded or multipart form, to exactly the route whose contract is
 * the one-click unsubscribe. The contract's strict schema then checks the
 * body is `List-Unsubscribe=One-Click`, and the route verifies its token.
 */
function isOneClickUnsubscribe(request: FastifyRequest): boolean {
  const { url, config } = request.routeOptions;
  const type = request.headers['content-type'];
  if (
    request.method !== 'POST' ||
    request.headers.origin !== undefined ||
    type === undefined ||
    !ONE_CLICK_TYPES.has(mediaType(type)) ||
    url !== ONE_CLICK_URL ||
    !isRegisteredFromContract({ config }) ||
    !('contract' in config)
  ) {
    return false;
  }
  const contract = config.contract as RouteContract;
  return 'oneClickUnsubscribe' in contract && contract.oneClickUnsubscribe === true;
}

const CLIENT_TOKEN_TYPE = 'application/x-www-form-urlencoded';

/**
 * Whether the request is an API client asking for a token (ADR 0044): a POST
 * with no `Origin` to a route whose contract is the client token route. It has
 * to be a urlencoded form, which `notAForm` checks. The contract's strict
 * schema then checks the form, and the route verifies the secret.
 */
function isClientTokenRequest(request: FastifyRequest): boolean {
  const { config } = request.routeOptions;
  if (
    request.method !== 'POST' ||
    request.headers.origin !== undefined ||
    !isRegisteredFromContract({ config }) ||
    !('contract' in config)
  ) {
    return false;
  }
  const contract = config.contract as RouteContract;
  return (
    contract.audience === 'public' && 'clientToken' in contract && contract.clientToken === true
  );
}

/** Whoever wrote the client sent the wrong kind of body, most often JSON: say which kind it takes. */
function notAForm(request: FastifyRequest): ApiError | undefined {
  const type = request.headers['content-type'];
  return type !== undefined && mediaType(type) === CLIENT_TOKEN_TYPE
    ? undefined
    : new ApiError(415, `Send the request as a form, with the content type ${CLIENT_TOKEN_TYPE}.`, {
        reason: 'not_form',
      });
}

/**
 * Whether the request is the mail relay posting a logged email (ADR 0062): a
 * JSON POST with no `Origin` to a route whose contract takes inbound mail. A
 * browser always names its origin on a POST, so a page cannot use this. The
 * route checks the relay's secret before it reads the message.
 */
function isInboundMailRequest(request: FastifyRequest): boolean {
  const { config } = request.routeOptions;
  const type = request.headers['content-type'];
  if (
    request.method !== 'POST' ||
    request.headers.origin !== undefined ||
    type === undefined ||
    !JSON_TYPE.test(type) ||
    !isRegisteredFromContract({ config }) ||
    !('contract' in config)
  ) {
    return false;
  }
  const contract = config.contract as RouteContract;
  return (
    contract.audience === 'public' && 'inboundMail' in contract && contract.inboundMail === true
  );
}

/**
 * Whether the request is an API client changing or looking up a record (ADR
 * 0066): a request with no `Origin` and an access token of our own form, to
 * a route whose contract lets a client call it. A browser always names its
 * origin on a change, so a page cannot use this, and a request with such a
 * token has its cookies ignored: the token alone says who calls, and the
 * policy checks it before anything runs.
 */
function isClientRequest(request: FastifyRequest): boolean {
  const { config } = request.routeOptions;
  return (
    request.headers.origin === undefined &&
    request.headers.authorization?.startsWith(CLIENT_BEARER) === true &&
    isRegisteredFromContract({ config }) &&
    'contract' in config &&
    clientReach(config.contract as RouteContract) !== null
  );
}

/**
 * Whether the request is to the agent endpoint (ADR 0056): the one route
 * registered with `agentEndpoint`, which reads a bearer token and never a
 * cookie.
 */
function isAgentEndpoint(request: FastifyRequest): boolean {
  return request.method === 'POST' && request.routeOptions.config.agentEndpoint === true;
}

function hasBody(request: FastifyRequest): boolean {
  const length = request.headers['content-length'];
  return (
    (length !== undefined && length !== '0') || request.headers['transfer-encoding'] !== undefined
  );
}

export function createAuth(settings: AuthSettings, deps: AuthDependencies): Auth {
  const { host, port, database, tls } = deps.database;
  const connection = {
    host,
    port,
    database,
    ...(tls === undefined ? {} : { tls }),
    applicationName: 'tps-api-auth',
    maxConnections: 5,
    log: (message: string, error: Error) => {
      deps.log.error({ err: error }, message);
    },
    warn: (message: string) => {
      deps.log.warn(message);
    },
  };
  const api = createDatabase<unknown>({
    ...connection,
    role: 'app_api',
    password: deps.database.password.reveal(),
  });
  const auth = createDatabase<unknown>({
    ...connection,
    role: 'app_auth',
    password: settings.databasePassword.reveal(),
  });
  const betterAuth = createBetterAuth(settings, auth);
  setOldestAuditCopyProvider(oldestPendingCopy(auth, deps.log));

  const resolve = appResolver(settings);
  const resolveApp = (request: FastifyRequest): App | null =>
    resolve(request.host, request.originalUrl);
  const onEmbedHost = embedHostCheck(settings);
  const readSession = sessionReader({ api, auth, resolveApp });

  const commonPasswords = deps.commonPasswords ?? loadCommonPasswords();
  if (commonPasswords === undefined) {
    deps.log.error(
      'The common-password list is missing or too short (apps/api/src/auth/common-passwords.txt), ' +
        'so no password can be set until it is added.',
    );
  }

  const clients = clientTracker();
  // Work started after a response, which close() waits for.
  const running = new Set<Promise<void>>();
  const routeDeps: RouteDependencies = {
    api,
    auth,
    log: deps.log,
    settings,
    sender: deps.sender,
    commonPasswords,
    lookUpPassword: deps.lookUpPassword ?? ((password) => lookUpPassword(password)),
    keepIdentifier: identifierKeeper(settings.secret),
    devices: deviceKeys(settings.secret),
    client: (requestId) => {
      const client = clients.get(requestId);
      if (client === undefined) {
        throw new Error('The request was not seen by the auth hook, or its client has gone.');
      }
      return client;
    },
    setHeader: (requestId, name, value) => {
      // A response whose client has gone takes no headers.
      const headers = clients.get(requestId)?.headers;
      headers?.set(name, [...(headers.get(name) ?? []), value]);
    },
    later: (work) => {
      const task = new Promise<void>((resolve) => setImmediate(resolve))
        .then(work)
        .catch((error: unknown) => {
          deps.log.error({ err: error }, 'Work after a response failed');
        })
        .finally(() => running.delete(task));
      running.add(task);
    },
  };
  const users = auth.$extendTables<AuthTables>();
  const accessLostSince: Auth['accessLostSince'] = async (
    userId,
    tenantId,
    since,
    app = 'console',
  ) => {
    const account = await users
      .selectFrom('auth.user')
      .select('status')
      .where('id', '=', userId)
      .executeTakeFirst();
    if (account?.status !== 'active') return true;
    const lost = await users
      .selectFrom('auth.audit_event')
      .select('id')
      .where('user_id', '=', userId)
      .where('occurred_at', '>', since)
      .where((eb) =>
        eb.or([
          eb('code', 'in', ['password_reset_completed', 'mfa_removed']),
          eb.and([
            eb('code', '=', 'sessions_revoked'),
            eb.or([eb('tenant_id', 'is', null), eb('tenant_id', '=', tenantId)]),
            // A role change ends sessions, and a connection reads its member's roles at each call.
            // Somebody who leaves the team and still uses the portal loses the console alone.
            eb.or([
              eb('reason', 'is', null),
              eb('reason', 'not in', [
                'roles_changed',
                ...(app === 'portal' ? ['staff_access_ended'] : []),
              ]),
            ]),
          ]),
        ]),
      )
      .limit(1)
      .executeTakeFirst();
    return lost !== undefined;
  };
  const totpKey = async () => (await betterAuth.$context).secretConfig;
  const ssoKeys = ssoSecretKeys(settings.secrets);
  const consoleBase = `${settings.origins.console}${settings.consolePathPrefix ?? ''}`;
  const routes = [
    ...authRoutes(routeDeps),
    ...mfaRoutes(routeDeps, totpKey),
    ...backupCodeRoutes(routeDeps),
    ...stepUpRoutes(routeDeps, totpKey),
    ...switchTenantRoutes(routeDeps),
    ...formatRoutes(routeDeps),
    ...ownNameRoutes(routeDeps),
    ...calendarRoutes({ ...routeDeps, accessLostSince }),
    ...invitationRoutes(routeDeps),
    ...authenticatorRoutes(routeDeps, totpKey),
    passwordChangeRoute(routeDeps),
    ...emailChangeRoutes(routeDeps),
    ...passkeyRoutes(routeDeps),
    ...ssoRoutes({
      ...routeDeps,
      keys: ssoKeys,
      jwks: new JwksCache(deps.sso?.keysFetcher),
      totpKey,
      ...(deps.sso?.fetcher === undefined ? {} : { fetcher: deps.sso.fetcher }),
    }),
    ...(settings.demo === true ? demoRoutes(routeDeps) : []),
  ];
  const invitations = {
    consoleBase: `${settings.origins.console}${settings.consolePathPrefix ?? ''}`,
    sender: deps.sender,
    accountId: async (email: string) =>
      (
        await users
          .selectFrom('auth.user')
          .select('id')
          .where('email', '=', email)
          .executeTakeFirst()
      )?.id,
  };

  if (settings.consolePathPrefix !== undefined) {
    deps.log.warn(
      'The console and portal share one host. A cross-site scripting bug in the portal could ' +
        'reach console routes. Give each app its own host name.',
    );
  }

  const notJson = (request: FastifyRequest): ApiError | undefined => {
    const type = request.headers['content-type'];
    return (hasBody(request) || type !== undefined) && !JSON_TYPE.test(type ?? '')
      ? new ApiError(415, undefined, { reason: 'not_json' })
      : undefined;
  };

  /**
   * The embed host's own rule (ADR 0035): a tenant's public routes and nothing
   * else, whatever its proxy lets through, written to only by its own pages.
   * No route reads a session here, because the host resolves to no app.
   */
  const embedRefusal = (request: FastifyRequest, read: boolean): ApiError | undefined => {
    if (request.routeOptions.url?.startsWith(EMBED_ROUTES) !== true) {
      return new ApiError(404, undefined, { reason: 'unknown_host' });
    }
    if (read) return undefined;
    if (request.headers.origin !== settings.embedOrigin) {
      return new ApiError(403, undefined, { reason: 'origin' });
    }
    return notJson(request);
  };

  /** Why the guard refuses a request, or undefined to let it through. */
  const refusal = (request: FastifyRequest): ApiError | undefined => {
    const read = READS.has(request.method);
    if (read && ANY_HOST.has(request.routeOptions.url ?? '')) return undefined;
    if (onEmbedHost(request.host)) return embedRefusal(request, read);
    const resolved = resolveApp(request);
    if (resolved === null) return new ApiError(404, undefined, { reason: 'unknown_host' });
    if (read) return undefined;
    if (resolved === 'portal' && isOneClickUnsubscribe(request)) return undefined;
    if (isClientTokenRequest(request)) return notAForm(request);
    if (isInboundMailRequest(request)) return undefined;
    if (settings.saml && resolved === 'console' && isSamlAcs(request)) return undefined;
    if (isAgentEndpoint(request)) {
      // An agent is a program, not a page: a request that names an origin came from a browser, and is refused.
      if (resolved !== 'console' || request.headers.origin !== undefined) {
        return new ApiError(403, undefined, { reason: 'origin' });
      }
    } else if (resolved === 'console' && isClientRequest(request)) {
      return notJson(request);
    } else if (request.headers.origin !== settings.origins[resolved]) {
      return new ApiError(403, undefined, { reason: 'origin' });
    }
    const type = request.headers['content-type'];
    if (type !== undefined && mediaType(type) === rawUploadContentType && takesRawUpload(request)) {
      return undefined;
    }
    return notJson(request);
  };

  const plugin: FastifyPluginAsync = async (app) => {
    app.addHook('onRequest', (request, reply, done) => {
      clients.track(request, reply);
      done(refusal(request));
    });
    app.addHook('onSend', (request, reply, payload, done) => {
      for (const [name, values] of clients.get(request.id)?.headers ?? []) {
        void reply.header(name, values);
      }
      done(null, payload);
    });
    await app.register(
      (scope, _options, done) => {
        if (settings.saml) registerSamlTransport(scope);
        registerRoutes(scope, routes, {
          readSession,
          inTenant: () => Promise.reject(new Error('Auth routes run with no tenant transaction.')),
          resolvers: {},
        });
        done();
      },
      { prefix: apiBasePath },
    );
  };
  // Its hooks apply to every route, not only those registered inside it.
  Object.assign(plugin, { [Symbol.for('skip-override')]: true });

  return {
    plugin,
    readSession,
    sessionProof: proofOf,
    createInvitation: (trx, actor, input) => createInvitation(invitations, trx, actor, input),
    revokeSessionsForMembership: (trx, change) =>
      revokeSessionsForMembership({ api, auth, log: deps.log }, trx, change),
    sso: ssoAdmin({
      auth,
      keys: ssoKeys,
      consoleBase,
      saml: settings.saml,
      lookupTxt: deps.sso?.lookupTxt ?? systemTxtLookup(),
      ...(deps.sso?.fetcher === undefined ? {} : { fetcher: deps.sso.fetcher }),
    }),
    async revokeSessions({ userId, tenant, requestId }) {
      const { count, event } = await auth.transaction().execute(async (trx) => ({
        count: await revokeAll(trx, {
          userId,
          ...(tenant === undefined ? {} : { tenantId: tenant }),
        }),
        // Signing out everywhere also ends the account's device cookies.
        devices: tenant === undefined ? await revokeDevices(trx, userId) : 0,
        event: await recordAuthEvent(trx, 'sessions_revoked', {
          requestId,
          userId,
          ...(tenant === undefined ? {} : { tenant }),
        }),
      }));
      await copyAuthEvent({ api, auth, log: deps.log }, event, tenant);
      return count;
    },
    accessLostSince,
    recordBreachCheckSetting: () => recordBreachCheckSetting(auth, settings.breachCheck),
    demoAllowed: async () => settings.demo !== true || (await isDemoDatabase(api)),
    async close() {
      setOldestAuditCopyProvider(undefined);
      await Promise.all(running);
      await Promise.all([api.destroy(), auth.destroy()]);
    },
  };
}
