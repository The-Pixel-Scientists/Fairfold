// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading, issuing and revoking sessions (ADR 0010, "Sessions"). A request's
// session comes only from the resolved app's cookie: its token's hash goes
// to auth.session_context(), as app_api, and nothing else is believed. A new
// state (sign-in, MFA completion, step-up, tenant switch) is always a new
// session with a new token, and the one it replaces is revoked in the same
// transaction, so the session id changes. A replacement locks the old
// session first, so two requests cannot both replace it.
//
// Every transaction that issues a session locks the user's row first, shared,
// and revoking all of a user's sessions locks it exclusively (ADR 0010). So a
// session is either committed before a revocation reads the sessions, and
// revoked by it, or issued after the revocation commits, by a transaction
// that then sees its changes, such as a new password.
//
// A session whose account holds a breached password (password/policy.ts)
// reaches only the password change, sign-out and the session read: on every
// other route it reads as no session at all. On those three it reads as
// complete, as stored, with passwordChangeRequired in its details.

import { sessionContext, touchSession, type Kysely, type Transaction } from '@pixel-scientists/db';
import type { RouteContract } from '@pixel-scientists/domain/api';
import { changePassword, getSession, signOut } from '@pixel-scientists/domain/auth';
import type { App } from '@pixel-scientists/domain/platform';
import type { FastifyRequest } from 'fastify';

import type { MfaState, RequestSession, SessionRead } from '../context.ts';
import { isRegisteredFromContract } from '../routes/register.ts';
import { hashToken, newToken, readToken, TIMEOUTS } from './cookies.ts';
import type { AuthTables } from './tables.ts';

/** What readSession() learnt beyond the context, for the auth routes. */
export interface SessionDetails {
  readonly tokenHash: Buffer;
  readonly expiresAt: Date;
  readonly reauthenticatedAt: Date | null;
  readonly ip: string;
  /** MFA is complete but the password must be changed first (ADR 0010). */
  readonly passwordChangeRequired: boolean;
}

/** The routes a session that must change its password reaches. */
const WHILE_CHANGE_REQUIRED: ReadonlySet<RouteContract> = new Set<RouteContract>([
  changePassword,
  getSession,
  signOut,
]);

/** The contract of the route the request matched, if it was registered from one. */
function contractOf(request: FastifyRequest): RouteContract | undefined {
  const { config } = request.routeOptions;
  if (!isRegisteredFromContract({ config })) return undefined;
  return (config as { contract?: RouteContract }).contract;
}

const details = new WeakMap<RequestSession, SessionDetails>();

/** The details of a session that readSession() returned. */
export function detailsOf(session: RequestSession): SessionDetails {
  const found = details.get(session);
  if (found === undefined) throw new Error('This session was not read by the auth module.');
  return found;
}

/**
 * The token hash of a session that readSession() returned, or undefined for
 * any other object. The policy sets it on a member's transaction, where
 * app.session_actor() reads it (ADR 0038).
 */
export const proofOf = (session: RequestSession): Buffer | undefined =>
  details.get(session)?.tokenHash;

export interface SessionDependencies {
  /** As app_api, for auth.session_context(). */
  readonly api: Kysely<unknown>;
  /** As app_auth, for last seen and the email address. */
  readonly auth: Kysely<unknown>;
  readonly resolveApp: (request: FastifyRequest) => App | null;
}

/** Reads a request's app and its live session, if any. */
export function sessionReader(deps: SessionDependencies) {
  const users = deps.auth.$extendTables<AuthTables>();
  return async (request: FastifyRequest): Promise<SessionRead> => {
    const app = deps.resolveApp(request);
    if (app === null) return { app, session: null };
    const token = readToken(request.headers.cookie, app);
    if (token === undefined) return { app, session: null };
    const tokenHash = hashToken(token);
    const row = await sessionContext(deps.api, tokenHash);
    if (row === undefined || row.app !== app) return { app, session: null };
    const passwordChangeRequired = row.mfaState === 'password_change_required';
    if (passwordChangeRequired) {
      const contract = contractOf(request);
      if (contract === undefined || !WHILE_CHANGE_REQUIRED.has(contract)) {
        return { app, session: null };
      }
    }
    await touchSession(deps.auth, tokenHash);

    let email: Promise<string> | undefined;
    const session: RequestSession = {
      userId: row.userId,
      app,
      tenant: row.tenant,
      mfa: passwordChangeRequired ? 'complete' : row.mfaState,
      recentAuthAt: row.reauthenticatedAt,
      email: () =>
        (email ??= users
          .selectFrom('auth.user')
          .select('email')
          .where('id', '=', row.userId)
          .executeTakeFirstOrThrow()
          .then((user) => user.email)),
    };
    details.set(session, {
      tokenHash,
      expiresAt: row.expiresAt,
      reauthenticatedAt: row.reauthenticatedAt,
      ip: request.ip,
      passwordChangeRequired,
    });
    return { app, session };
  };
}

export interface NewSession {
  readonly userId: string;
  readonly app: App;
  readonly tenantId: string;
  readonly mfa: MfaState;
  /** Re-authenticated now (true), at this time, or not yet (false). */
  readonly reauthenticated: boolean | Date;
  /** When it ends at the latest: by default the app's absolute timeout from now. */
  readonly expiresAt?: Date;
  readonly ip: string;
  readonly userAgent?: string;
  /** The hash of the session this one replaces, which is revoked. */
  readonly replaces?: Buffer;
  /**
   * The funder whose single sign-on vouched for it, which must be `tenantId`:
   * the session never moves to another funder (migration 0200).
   */
  readonly ssoTenantId?: string | null;
}

/**
 * How a transaction locks a user's row: 'share' to issue sessions, 'update'
 * to revoke them all, and 'no key update' to issue sessions and also update
 * the row, so two such transactions take turns rather than deadlock.
 */
export type UserLock = 'share' | 'no key update' | 'update';

/** Lock the user's row until `trx` ends, as app_auth, and say whether the user is active. */
export async function lockUser(
  trx: Transaction<unknown>,
  userId: string,
  mode: UserLock,
): Promise<boolean> {
  const query = trx
    .$extendTables<AuthTables>()
    .selectFrom('auth.user')
    .select('status')
    .where('id', '=', userId);
  const locked =
    mode === 'share'
      ? query.forShare()
      : mode === 'update'
        ? query.forUpdate()
        : query.forNoKeyUpdate();
  return (await locked.executeTakeFirst())?.status === 'active';
}

/** The user's password hash as it is now, in `trx`, if they have one. Read after lockUser(). */
export async function currentPassword(
  trx: Transaction<unknown>,
  userId: string,
): Promise<string | undefined> {
  const account = await trx
    .$extendTables<AuthTables>()
    .selectFrom('auth.account')
    .select('password')
    .where('user_id', '=', userId)
    .where('provider_id', '=', 'credential')
    .executeTakeFirst();
  return account?.password;
}

/**
 * Issue a session in `trx`, as app_auth, and return its token for the
 * cookie. The token itself is never stored. The caller locks the user first
 * (lockUser or lockSession); taking it here as well makes sure of it.
 */
export async function issueSession(trx: Transaction<unknown>, next: NewSession): Promise<string> {
  if (!(await lockUser(trx, next.userId, 'share'))) {
    throw new Error('A session cannot be issued to a user who is not active.');
  }
  if (next.replaces !== undefined) await revoke(trx, next.replaces);
  const token = newToken();
  const { reauthenticated } = next;
  await trx
    .$extendTables<AuthTables>()
    .insertInto('auth.session')
    .values((eb) => ({
      user_id: next.userId,
      token_hash: hashToken(token),
      app: next.app,
      active_tenant_id: next.tenantId,
      mfa_state: next.mfa,
      expires_at: next.expiresAt ?? new Date(Date.now() + TIMEOUTS[next.app].absolute * 1000),
      reauthenticated_at: reauthenticated === true ? eb.fn<Date>('now') : reauthenticated || null,
      ip_address: next.ip,
      user_agent: next.userAgent?.slice(0, 1024) ?? null,
      sso_tenant_id: next.ssoTenantId ?? null,
    }))
    .execute();
  return token;
}

export type StoredSession = Pick<
  AuthTables['auth.session'],
  'user_id' | 'app' | 'active_tenant_id' | 'mfa_state' | 'expires_at' | 'reauthenticated_at'
> & {
  /** Set when a funder's single sign-on vouched for it: the only funder it may be active in. */
  readonly sso_tenant_id: string | null;
  readonly mfa_failures: number;
  readonly token_hash: Buffer;
  /** The address it was issued to, as plainAddress() gave it. */
  readonly ip_address: string;
};

/**
 * The unrevoked session of the active user `userId` whose token hashes to
 * `tokenHash`, locked until `trx` ends, after the user (lockUser) with `mode`.
 */
export async function lockSession(
  trx: Transaction<unknown>,
  userId: string,
  tokenHash: Buffer,
  mode: Exclude<UserLock, 'update'> = 'share',
): Promise<StoredSession | undefined> {
  if (!(await lockUser(trx, userId, mode))) return undefined;
  return trx
    .$extendTables<AuthTables>()
    .selectFrom('auth.session')
    .select((eb) => [
      'token_hash',
      'user_id',
      'app',
      'active_tenant_id',
      'mfa_state',
      'mfa_failures',
      'expires_at',
      'reauthenticated_at',
      'sso_tenant_id',
      eb.fn<string>('host', ['ip_address']).as('ip_address'),
    ])
    .where('token_hash', '=', tokenHash)
    .where('user_id', '=', userId)
    .where('revoked_at', 'is', null)
    .forUpdate()
    .executeTakeFirst();
}

/**
 * Replace a locked session with a new one, with a new id and token, in
 * `trx`. Only `change` differs: its user, app and absolute end carry over,
 * so a new state never extends a session, and so does its last
 * re-authentication unless `change` says it is now (true) or none (false).
 */
export function rotateSession(
  trx: Transaction<unknown>,
  current: StoredSession,
  change: {
    readonly mfa?: MfaState;
    readonly tenantId?: string;
    readonly reauthenticated?: boolean | undefined;
    readonly ip: string;
    readonly userAgent?: string | undefined;
  },
): Promise<string> {
  const tenantId = change.tenantId ?? current.active_tenant_id;
  if (tenantId === null) throw new Error('A session with no active tenant cannot be replaced.');
  return issueSession(trx, {
    userId: current.user_id,
    app: current.app,
    tenantId,
    mfa: change.mfa ?? current.mfa_state,
    reauthenticated: change.reauthenticated ?? current.reauthenticated_at ?? false,
    expiresAt: current.expires_at,
    ip: change.ip,
    ...(change.userAgent === undefined ? {} : { userAgent: change.userAgent }),
    replaces: current.token_hash,
    ssoTenantId: current.sso_tenant_id,
  });
}

/** Revoke the session whose token hashes to `tokenHash`, in `trx`, as app_auth. */
export async function revoke(trx: Transaction<unknown>, tokenHash: Buffer): Promise<void> {
  await trx
    .$extendTables<AuthTables>()
    .updateTable('auth.session')
    .set((eb) => ({ revoked_at: eb.fn<Date>('now') }))
    .where('token_hash', '=', tokenHash)
    .where('revoked_at', 'is', null)
    .execute();
}

/**
 * Revoke every live session of a user, or those active in one tenant or app, in
 * `trx`, as app_auth. It locks the user first, so no session is being issued
 * meanwhile.
 */
export async function revokeAll(
  trx: Transaction<unknown>,
  target: { readonly userId: string; readonly tenantId?: string; readonly app?: App },
): Promise<number> {
  await lockUser(trx, target.userId, 'update');
  let query = trx
    .$extendTables<AuthTables>()
    .updateTable('auth.session')
    .set((eb) => ({ revoked_at: eb.fn<Date>('now') }))
    .where('user_id', '=', target.userId)
    .where('revoked_at', 'is', null);
  if (target.tenantId !== undefined) query = query.where('active_tenant_id', '=', target.tenantId);
  if (target.app !== undefined) query = query.where('app', '=', target.app);
  const result = await query.executeTakeFirst();
  return Number(result.numUpdatedRows);
}
