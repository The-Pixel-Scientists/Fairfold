// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The auth routes (S02-01's contracts): sign-up, sign-in, password reset,
// reading the session and signing out, and what the other auth routes
// share. The MFA, step-up and switch routes are in their own files.

import {
  sessionContext,
  sessionMemberships,
  withTenant,
  type Kysely,
  type TenantId,
} from '@pixel-scientists/db';
import { getSession, signOut, type Session } from '@pixel-scientists/domain/auth';
import { peopleByUserIds } from '@pixel-scientists/party/server';
import {
  funderRolesFrom,
  isRoleOf,
  moduleOn,
  moduleSchema,
  permissionsFor,
  readNavigation,
  readWording,
  readyModuleIds,
  wordingEntries,
  type App,
  type FormatCountry,
  type NavigationLayout,
  type Permission,
  type ReadyModuleId,
  type WordingEntry,
  formatCountryOf,
  currencyOf,
  type Currency,
} from '@pixel-scientists/domain/platform';

import type { MfaState, RequestContext, RequestSession } from '../context.ts';
import type { Sender } from '../email/sender.ts';
import { openTo } from '../membership-status.ts';
import { STEP_UP_WINDOW_MS } from '../policy/index.ts';
import { ApiError } from '../problems.ts';
import { route, type Route } from '../routes/register.ts';
import { clearedCookie, hashToken, sessionCookie } from './cookies.ts';
import { copyAuthEvent, recordAuthEvent, type CopyDependencies } from './events.ts';
import type { DeviceKeys } from './limits/device-cookie.ts';
import type { BreachAnswer } from './password/range.ts';
import { requestResetRoute } from './password-reset.ts';
import { completeResetRoute } from './password-reset-complete.ts';
import { detailsOf, revoke } from './sessions.ts';
import type { AuthSettings } from './settings.ts';
import { signInRoutes } from './sign-in.ts';
import { signUpRoutes } from './sign-up.ts';
import type { TenantTables } from './tables.ts';

export interface RouteDependencies extends CopyDependencies {
  readonly settings: AuthSettings;
  /** Sends the auth emails. Until main.ts passes one, they are logged as not sent. */
  readonly sender: Sender | undefined;
  /** The bundled common-password list, or undefined if it did not load: then no password can be set. */
  readonly commonPasswords: ReadonlySet<string> | undefined;
  /** The breached-password lookup (password/range.ts), unless settings.breachCheck is off. */
  readonly lookUpPassword: (password: string) => Promise<BreachAnswer>;
  /** A typed identifier as counters and events keep it (limits.ts). */
  readonly keepIdentifier: (typed: string) => string;
  /** The keys that sign and check device cookies (limits/device-cookie.ts). */
  readonly devices: DeviceKeys;
  /** The client of the request with this id, as Fastify derived it through the trusted proxies. */
  readonly client: (requestId: string) => {
    readonly ip: string;
    readonly userAgent?: string;
    readonly cookie?: string;
  };
  /** Adds a header to the response to the request with this id. */
  readonly setHeader: (requestId: string, name: string, value: string) => void;
  /** Runs work after the response is sent, logging any failure. */
  readonly later: (work: () => Promise<void>) => void;
}

interface Active {
  readonly membership: NonNullable<
    Extract<Session, { app: 'console'; mfa: 'complete' }>['activeMembership']
  >;
  readonly permissions: Permission[];
  readonly modules: ReadyModuleId[];
  readonly timeZone: string;
  readonly baseCurrency: Currency;
  readonly formats: { readonly organisation: FormatCountry; readonly own: FormatCountry | null };
  readonly wording: WordingEntry[];
  readonly navigation: NavigationLayout;
  /** The member's name on their record at this funder, if it has one. */
  readonly name: string | null;
}

/** The roles in `names` that belong to `app`: a funder's own roles belong to the console (issue 90). */
export function appRoles(names: readonly string[], app: App): string[] {
  return names.filter((name) => isRoleOf(name, app));
}

/**
 * The permissions whose module is on by moduleOn(), given the tenant's stored
 * switches by module. A permission whose first segment is not a module is
 * dropped.
 */
export function onModulePermissions(
  permissions: readonly Permission[],
  stored: ReadonlyMap<string, boolean>,
): Permission[] {
  return permissions.filter((permission) => {
    const module = moduleSchema.safeParse(permission.split('.', 1)[0]);
    return module.success && moduleOn(module.data, stored.get(module.data));
  });
}

/**
 * The switchable modules on by moduleOn(), given the tenant's stored switches
 * by module: a module without a row is off (ADR 0024).
 */
export function onModules(stored: ReadonlyMap<string, boolean>): ReadyModuleId[] {
  return readyModuleIds.filter((module) => moduleOn(module, stored.get(module)));
}

/**
 * The session's membership, open to its app, with its roles for that app,
 * the permissions they give in the modules on for the tenant by moduleOn(),
 * and those modules. None if it has no role in this app.
 */
async function activeMembership(
  api: Kysely<unknown>,
  tenant: TenantId,
  userId: string,
  app: App,
): Promise<Active | null> {
  return withTenant(api, tenant, async (tx) => {
    const db = tx.$extendTables<TenantTables>();
    const row = await db
      .selectFrom('app.membership as m')
      .innerJoin('app.tenant as t', 't.id', 'm.tenant_id')
      .select([
        'm.id',
        'm.roles',
        'm.formats as own_formats',
        't.slug',
        't.name',
        't.timezone',
        't.base_currency',
        't.formats',
        't.wording',
        't.navigation',
      ])
      .where('m.user_id', '=', userId)
      .where(openTo(app, 'm'))
      .where('t.status', '=', 'active')
      .executeTakeFirst();
    if (row === undefined) return null;
    const held = appRoles(row.roles, app);
    if (held.length === 0) return null;
    const switches = await db
      .selectFrom('app.tenant_module')
      .select(['module', 'enabled'])
      .execute();
    const stored = new Map(switches.map(({ module, enabled }) => [module, enabled]));
    const person = (await peopleByUserIds(tx, [userId])).get(userId);
    const name = [person?.givenName, person?.familyName]
      .filter((part) => part !== undefined && part !== null && part.trim() !== '')
      .join(' ');
    // The funder's own permissions for its roles (migration 0199).
    const funder = funderRolesFrom(
      await db.selectFrom('app.tenant_role').select(['key', 'permissions']).execute(),
    );
    return {
      membership: { id: row.id, tenant: { slug: row.slug, name: row.name }, roles: held },
      permissions: onModulePermissions(permissionsFor(held, app, funder), stored),
      modules: onModules(stored),
      timeZone: row.timezone,
      baseCurrency: currencyOf(row.base_currency),
      formats: {
        organisation: formatCountryOf(row.formats),
        own: row.own_formats === null ? null : formatCountryOf(row.own_formats, row.formats),
      },
      wording: wordingEntries(readWording(row.wording)),
      navigation: readNavigation(row.navigation),
      name: name === '' ? null : name,
    };
  });
}

/**
 * The answer for a session whose password was found in a data breach
 * (ADR 0010): it reaches only the password change and sign-out, so the
 * apps are told to change the password rather than given the session.
 */
export function passwordChangeRequired(): ApiError {
  return new ApiError(
    403,
    'This password has appeared in a data breach, so change it before you continue.',
    { reason: 'password_change_required' },
  );
}

/** What the apps see of a session. */
export interface SessionView {
  readonly userId: string;
  readonly email: string;
  readonly app: App;
  readonly tenant: TenantId;
  readonly mfa: MfaState;
  readonly expiresAt: Date;
  readonly reauthenticatedAt: Date | null;
  /** The hash of its token, for the memberships it can switch to. */
  readonly tokenHash: Buffer;
}

/** The session as the apps read it (sessionSchema). */
export async function sessionBody(api: Kysely<unknown>, view: SessionView): Promise<Session> {
  const common = {
    user: { id: view.userId, email: view.email },
    expiresAt: view.expiresAt.toISOString(),
    app: view.app,
    mfa: view.mfa,
  };
  if (view.mfa === 'enrol' || view.mfa === 'verify') {
    return {
      ...common,
      recentAuthUntil: null,
      activeMembership: null,
      memberships: [],
      permissions: [],
      modules: [],
    } as Session;
  }
  const [active, all] = await Promise.all([
    activeMembership(api, view.tenant, view.userId, view.app),
    sessionMemberships(api, view.tokenHash),
  ]);
  const memberships = all.flatMap(({ membershipId, slug, name, roles: names }) => {
    const held = appRoles(names, view.app);
    return held.length === 0 ? [] : [{ id: membershipId, tenant: { slug, name }, roles: held }];
  });
  return {
    ...common,
    user: { ...common.user, ...(active && { name: active.name }) },
    recentAuthUntil:
      view.reauthenticatedAt === null
        ? null
        : new Date(view.reauthenticatedAt.getTime() + STEP_UP_WINDOW_MS).toISOString(),
    activeMembership: active?.membership ?? null,
    memberships,
    permissions: active?.permissions ?? [],
    modules: active?.modules ?? [],
    ...(active && {
      timeZone: active.timeZone,
      baseCurrency: active.baseCurrency,
      formats: active.formats,
      wording: active.wording,
      navigation: active.navigation,
    }),
  } as Session;
}

/**
 * Answer with the session just issued: set its cookie, and give its body,
 * read back through auth.session_context(), which is the source of its
 * tenant from here on.
 */
export async function answerWithSession(
  deps: RouteDependencies,
  requestId: string,
  token: string,
  email: string,
): Promise<{ tenant: TenantId; body: Session }> {
  const tokenHash = hashToken(token);
  const session = await sessionContext(deps.api, tokenHash);
  if (session === undefined) throw new Error('The new session could not be read.');
  deps.setHeader(requestId, 'set-cookie', sessionCookie(session.app, token));
  if (session.mfaState === 'password_change_required') throw passwordChangeRequired();
  const body = await sessionBody(deps.api, {
    userId: session.userId,
    email,
    app: session.app,
    tenant: session.tenant,
    mfa: session.mfaState,
    expiresAt: session.expiresAt,
    reauthenticatedAt: session.reauthenticatedAt,
    tokenHash,
  });
  return { tenant: session.tenant, body };
}

export function sessionOf(context: RequestContext): RequestSession {
  // The route's `session: 'any'` has already refused a request without one.
  if (context.session === null) throw new ApiError(401);
  return context.session;
}

export function authRoutes(deps: RouteDependencies): Route[] {
  return [
    ...signUpRoutes(deps),
    ...signInRoutes(deps),
    requestResetRoute(deps),
    completeResetRoute(deps),

    route(getSession, async ({ context }) => {
      const session = sessionOf(context);
      const details = detailsOf(session);
      if (details.passwordChangeRequired) throw passwordChangeRequired();
      const { expiresAt, reauthenticatedAt, tokenHash } = details;
      return sessionBody(deps.api, {
        ...session,
        email: await session.email(),
        expiresAt,
        reauthenticatedAt,
        tokenHash,
      });
    }),

    route(signOut, async ({ context }) => {
      const session = sessionOf(context);
      const { tokenHash, ip } = detailsOf(session);
      const event = await deps.auth.transaction().execute(async (trx) => {
        await revoke(trx, tokenHash);
        return recordAuthEvent(trx, 'signed_out', {
          requestId: context.requestId,
          userId: session.userId,
          tenant: session.tenant,
          ip,
        });
      });
      await copyAuthEvent(deps, event, session.tenant);
      deps.setHeader(context.requestId, 'set-cookie', clearedCookie(session.app));
      return undefined;
    }),
  ];
}
