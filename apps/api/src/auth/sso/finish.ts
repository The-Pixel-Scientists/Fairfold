// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The end of every single sign-on, OIDC or SAML (ADR 0010, SSO). By the time
// it gets here the provider's answer has been checked, in the browser that
// started. This decides who the answer names, and gives them a session or
// says why not.
//
// The address must be in one of the provider's verified domains. Only people
// the funder has let in sign in: an SSO identity already linked, an account
// with the same address, or an address with a pending invitation to the
// funder, for whom an account is made. Anyone else is refused, and nothing
// is made for them. The session waits for local MFA unless the provider
// asserted it (oidc/mfa.ts).
//
// For a step-up the answer takes the place of the password: the identity
// must be the session's own, and the session, named by its token's hash, is
// replaced by one re-authenticated now. It makes and links nothing.
//
// Every refusal ends on the console's failure page with a reason code, never
// the provider's own words, and records sign_in_failed.

import { withTenant, type TenantId, type Transaction } from '@pixel-scientists/db';

import { factorsOf } from '../authenticators/guard.ts';
import { sessionCookie } from '../cookies.ts';
import { copyAuthEvent, recordAuthEvent } from '../events.ts';
import type { RouteDependencies } from '../routes.ts';
import { issueSession, lockSession, rotateSession } from '../sessions.ts';
import { tenantBase } from '../sign-up.ts';
import type { AuthTables, TenantTables } from '../tables.ts';
import { clearedBrowserCookie } from './oidc/flow.ts';
import { ssoMfaState } from './oidc/mfa.ts';
import type { SsoTables } from './tables.ts';

/** How long ago the provider may have asked for a step-up's sign-in, in seconds. */
export const STEP_UP_AUTH_AGE = 300;

/** The console page a completed step-up lands on, which goes back to where the person was. */
export const STEP_UP_DONE_PATH = '/sign-in/sso/confirmed';

/** Why a sign-in was refused, as the console's failure page and the auth event name it. */
export type Refusal =
  | 'expired'
  | 'refused'
  | 'provider_refused'
  | 'token_refused'
  | 'not_started_here'
  | 'email_missing'
  | 'foreign_domain'
  | 'not_invited'
  | 'not_active'
  | 'not_you';

export class SignInRefused extends Error {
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
export type Sso = Transaction<SsoAuthTables>;
export const asSso = (trx: Transaction<unknown>): Sso => trx.$extendTables<SsoAuthTables>();

/** The domain of an address, in lower case, or undefined for anything without one. */
export function domainOf(email: string): string | undefined {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return undefined;
  return email.slice(at + 1).toLowerCase();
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

/** Whether the person is a member of the tenant, or has an invitation waiting there. */
async function letIn(
  deps: RouteDependencies,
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
  deps: RouteDependencies,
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

/** A sign-in or step-up about to start at a provider. */
export interface SsoStart {
  readonly tenant: TenantId;
  readonly slug: string;
  readonly providerId: string;
  readonly stepUp?: StepUp;
}

/** Where to send the browser, and the token its cookie holds until it is back. */
export interface Begun {
  readonly url: string;
  readonly browser: string;
}

/** Whose step-up it is, and the hash of the session's token, in base64url. */
export interface StepUp {
  readonly userId: string;
  readonly session: string;
}

/** Where a finish is happening: the request, the funder it names, and who is asking. */
export interface Finish {
  readonly requestId: string;
  readonly tenant: TenantId;
  readonly slug: string;
  readonly ip: string;
  readonly userAgent: string | undefined;
}

/** What a provider's checked answer says. */
export interface Identified {
  readonly providerId: string;
  /** Who the person is at the provider. */
  readonly subject: string;
  readonly email: string;
  /** Whether the provider asserted MFA in one of the ways its settings name. */
  readonly asserted: boolean;
  /** For Google: the account's Workspace domain, or empty for a personal one. */
  readonly workspace?: string;
  readonly stepUp?: StepUp;
}

/** Send the browser on, and forget the flow it was in. */
function go(deps: RouteDependencies, { requestId, slug }: Finish, path: string): void {
  deps.setHeader(requestId, 'set-cookie', clearedBrowserCookie());
  deps.setHeader(requestId, 'location', `${tenantBase(deps, 'console', slug)}${path}`);
}

/** Record why nobody was signed in, and show the failure page. */
export async function refuseSignIn(
  deps: RouteDependencies,
  at: Finish,
  refused: SignInRefused,
): Promise<void> {
  await deps.auth.transaction().execute((trx) =>
    recordAuthEvent(trx, 'sign_in_failed', {
      requestId: at.requestId,
      tenant: at.tenant,
      ip: at.ip,
      reason: `sso_${refused.code}`.slice(0, 64),
      ...(refused.userId === undefined ? {} : { userId: refused.userId }),
    }),
  );
  go(deps, at, `/sign-in/sso/failed?reason=${refused.reason}`);
}

/** Give the person their session and send them on, or throw SignInRefused. */
export async function completeSignIn(
  deps: RouteDependencies,
  at: Finish,
  who: Identified,
): Promise<void> {
  const { requestId, tenant, ip } = at;
  const { email, stepUp } = who;
  const agent = at.userAgent === undefined ? {} : { userAgent: at.userAgent };
  const domain = domainOf(email);
  const userId = await withTenant(deps.auth, tenant, async (trx) => {
    const db = asSso(trx);
    if (domain === undefined || !(await verifiedFor(db, who.providerId, domain))) {
      throw new SignInRefused('foreign_domain');
    }
    if (who.workspace !== undefined && !(await verifiedFor(db, who.providerId, who.workspace))) {
      throw new SignInRefused('foreign_domain', 'google_workspace_missing');
    }
    if (stepUp === undefined) {
      return personFor(deps, db, tenant, who.providerId, who.subject, email);
    }
    const linked = await db
      .selectFrom('auth.account')
      .select('user_id')
      .where('provider_id', '=', who.providerId)
      .where('account_id', '=', who.subject)
      .executeTakeFirst();
    if (linked?.user_id !== stepUp.userId) {
      throw new SignInRefused('not_you', 'step_up_other_person', stepUp.userId);
    }
    return stepUp.userId;
  });
  if (stepUp !== undefined) {
    const replaced = await deps.auth.transaction().execute(async (trx) => {
      const current = await lockSession(trx, userId, Buffer.from(stepUp.session, 'base64url'));
      if (current?.app !== 'console' || current.active_tenant_id !== tenant) {
        return undefined;
      }
      const token = await rotateSession(trx, current, {
        reauthenticated: true,
        ip,
        ...agent,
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
    go(deps, at, STEP_UP_DONE_PATH);
    return;
  }
  if (!(await letIn(deps, tenant, userId, email))) {
    throw new SignInRefused('not_invited', 'not_invited', userId);
  }

  const issued = await deps.auth.transaction().execute(async (trx) => {
    const factors = await factorsOf(trx, userId);
    let token: string;
    try {
      token = await issueSession(trx, {
        userId,
        app: 'console',
        tenantId: tenant,
        mfa: ssoMfaState(who.asserted, factors.length > 0),
        reauthenticated: true,
        ip,
        ...agent,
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
      reason: who.asserted ? 'sso_mfa' : 'sso',
    });
    return { token, event };
  });
  await copyAuthEvent(deps, issued.event, tenant);
  deps.setHeader(requestId, 'set-cookie', sessionCookie('console', issued.token));
  go(deps, at, '/sign-in/sso');
}
