// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Password sign-in to a tenant's console or portal (ADR 0010). The attempt
// is charged to its limits first, its device's alone if it has a valid
// device cookie for the account, and a delayed attempt is refused without
// checking the password. An unknown address costs a dummy hash, and every
// failure gets the same problem. Success issues a session for the resolved
// app with the slug's tenant active. It waits for MFA if the account holds a
// factor, in either app, or to enrol one in the console; MFA's completion
// gives the charge back and keeps the device. A portal session for an
// account with no factor needs none and does both now. A portal sign-in
// with no membership in the tenant makes the person an applicant there.
//
// Once the password is verified, an account whose breach check is pending
// is looked up again (password/policy.ts). An account whose password is
// found breached signs in only if it holds a factor, and its session is
// then restricted to changing the password once MFA completes; without a
// factor it gets no session, and the attempt is given back.

import {
  chargeRateLimits,
  refundSignIn,
  sessionContext,
  signInScopes,
  withTenant,
  type TenantId,
} from '@pixel-scientists/db';
import { signIn } from '@pixel-scientists/domain/auth';

import { recordAudit } from '../audit/writer.ts';
import { ApiError } from '../problems.ts';
import { route, type Route } from '../routes/register.ts';
import { factorsOf } from './authenticators/guard.ts';
import { hashToken, sessionCookie } from './cookies.ts';
import { copyAuthEvent, recordAuthEvent } from './events.ts';
import { plainAddress } from './limits.ts';
import { countedClient, rememberDevice } from './limits/devices.ts';
import { recheckAtSignIn, recordRecheck } from './password/policy.ts';
import { verifyNothing, verifyPassword } from './passwords.ts';
import { passwordChangeRequired, sessionBody, type RouteDependencies } from './routes.ts';
import { currentPassword, issueSession, lockUser } from './sessions.ts';
import { appOf, tenantOf, tooMany } from './sign-up.ts';
import type { AuthTables, TenantTables } from './tables.ts';

const SIGN_IN_FAILED = 'The email address or password is not right. Check them and try again.';
const PASSWORD_BREACHED =
  'This password has appeared in a data breach, so it can no longer be used to sign in. ' +
  'Choose "Forgot your password?" to get a reset link by email, then set a new password.';

/**
 * Make the user an applicant in the tenant, as app_api, unless they hold a
 * membership there. One that ended when their record was erased (ADR 0027)
 * opens again, so they can apply afresh; one that ever held another role
 * does not, since only an administrator lets staff back in. An applicant who
 * left the team is still one (membership-status.ts), so nothing is opened.
 */
export async function joinAsApplicant(
  deps: RouteDependencies,
  tenant: TenantId,
  userId: string,
  requestId: string,
): Promise<void> {
  await withTenant(deps.api, tenant, async (tx) => {
    const created = await tx
      .$extendTables<TenantTables>()
      .insertInto('app.membership')
      .values({ tenant_id: tenant, user_id: userId, roles: ['applicant'] })
      .onConflict((conflict) => conflict.columns(['tenant_id', 'user_id']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (created === undefined) {
      const reopened = await tx
        .$extendTables<TenantTables>()
        .updateTable('app.membership')
        .set({ status: 'active' })
        .where('user_id', '=', userId)
        .where('status', '=', 'removed')
        .where((eb) => eb('roles', '=', eb.val(['applicant'])))
        .returning('id')
        .executeTakeFirst();
      if (reopened === undefined) return;
      await recordAudit(
        tx,
        { kind: 'user', membershipId: reopened.id, requestId },
        {
          action: 'platform.membership.reinstated',
          entityId: reopened.id,
          changes: { 'app.membership.status': { before: 'removed', after: 'active' } },
        },
      );
      return;
    }
    await recordAudit(
      tx,
      { kind: 'user', membershipId: created.id, requestId },
      {
        action: 'platform.membership.created',
        entityId: created.id,
        changes: { 'app.membership.roles': { after: ['applicant'] } },
      },
    );
  });
}

export function signInRoutes(deps: RouteDependencies): Route[] {
  const users = deps.auth.$extendTables<AuthTables>();

  return [
    route(signIn, async ({ context, input }) => {
      const { requestId } = context;
      const app = appOf(context);
      const tenant = await tenantOf(deps.auth, input.params.slug);
      const { email, password } = input.body;
      const { ip: address, userAgent } = deps.client(requestId);
      const ip = plainAddress(address);
      const identifier = deps.keepIdentifier(email);
      const client = { identifier, ip };
      const counted = await countedClient(deps, requestId, app, email, client);

      const charged = await chargeRateLimits(deps.auth, signInScopes(counted), counted);
      if (charged.refused) throw tooMany(deps, requestId, charged.retryAfter);

      const account = await users
        .selectFrom('auth.user as u')
        .leftJoin('auth.account as a', (join) =>
          join.onRef('a.user_id', '=', 'u.id').on('a.provider_id', '=', 'credential'),
        )
        .select([
          'u.id',
          'u.status',
          'u.email_verified',
          'a.password',
          'a.breach_check_pending_since',
          'a.password_breached_at',
        ])
        .where('u.email', '=', email)
        .executeTakeFirst();
      const matched = account?.password
        ? await verifyPassword(account.password, password)
        : await verifyNothing(password);

      /** Record a failed attempt, and the limits it reached, and refuse it. */
      const refuse = async (reason: string): Promise<never> => {
        const user = account === undefined ? {} : { userId: account.id, tenant: tenant.id };
        await deps.auth.transaction().execute(async (trx) => {
          await recordAuthEvent(trx, 'sign_in_failed', { requestId, ...user, ...client, reason });
          for (const scope of charged.reached) {
            await recordAuthEvent(trx, 'rate_limit_reached', {
              requestId,
              ...user,
              ...client,
              reason: scope,
            });
          }
        });
        throw new ApiError(401, SIGN_IN_FAILED, { reason: 'sign_in_failed' });
      };

      if (account === undefined) return refuse('unknown_identifier');
      if (!matched) return refuse('bad_password');
      if (account.status !== 'active' || !account.email_verified) return refuse('not_active');

      const userId = account.id;
      const verified = account.password;
      const recheck = await recheckAtSignIn(
        deps,
        requestId,
        account.breach_check_pending_since,
        password,
      );
      const breached = account.password_breached_at !== null || recheck === 'breached';
      const issued = await deps.auth.transaction().execute(async (trx) => {
        // Take turns with a reset or revocation for the user, then make sure
        // the password checked above is still theirs: one that a reset has
        // replaced meanwhile does not sign in.
        if (!(await lockUser(trx, userId, 'share'))) return 'not_active';
        if ((await currentPassword(trx, userId)) !== verified) return 'bad_password';
        if (recheck !== undefined) await recordRecheck(trx, userId, recheck);
        const factors = await factorsOf(trx, userId);
        if (breached && factors.length === 0) {
          await refundSignIn(trx, counted);
          await recordAuthEvent(trx, 'sign_in_failed', {
            requestId,
            userId,
            tenant: tenant.id,
            ...client,
            reason: 'password_breached',
          });
          return { breached: true } as const;
        }
        const mfa = factors.length > 0 ? 'verify' : app === 'console' ? 'enrol' : 'not_required';
        // A sign-in that waits for MFA has its charge given back, and its
        // device kept, only once MFA completes.
        let device: string | undefined;
        if (mfa === 'not_required') {
          await refundSignIn(trx, counted);
          device = await rememberDevice(trx, deps, requestId, app, userId);
        }
        return {
          device,
          token: await issueSession(trx, {
            userId,
            app,
            tenantId: tenant.id,
            mfa,
            reauthenticated: true,
            ip,
            ...(userAgent === undefined ? {} : { userAgent }),
          }),
          event: await recordAuthEvent(trx, 'sign_in_succeeded', {
            requestId,
            userId,
            tenant: tenant.id,
            ...client,
          }),
        };
      });
      if (typeof issued === 'string') return refuse(issued);
      if ('breached' in issued) {
        throw new ApiError(403, PASSWORD_BREACHED, { reason: 'password_breached' });
      }
      const { token, event, device } = issued;

      // The new session is the source of its tenant from here on.
      const tokenHash = hashToken(token);
      const session = await sessionContext(deps.api, tokenHash);
      if (session === undefined) throw new Error('The new session could not be read.');
      if (app === 'portal') await joinAsApplicant(deps, session.tenant, userId, requestId);
      await copyAuthEvent(deps, event, session.tenant);
      deps.setHeader(requestId, 'set-cookie', sessionCookie(app, token));
      if (device !== undefined) deps.setHeader(requestId, 'set-cookie', device);
      if (session.mfaState === 'password_change_required') throw passwordChangeRequired();
      return sessionBody(deps.api, {
        userId,
        email,
        app,
        tenant: session.tenant,
        mfa: session.mfaState,
        expiresAt: session.expiresAt,
        reauthenticatedAt: session.reauthenticatedAt,
        tokenHash,
      });
    }),
  ];
}
