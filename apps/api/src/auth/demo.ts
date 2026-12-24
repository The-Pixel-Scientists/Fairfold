// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Persona sign-in for the hosted demo (ADR 0051). createAuth() registers
// these routes only with TPS_DEMO=1, and the API does not start with it
// unless its database carries the demo mark (main.ts). A persona signs in
// to one fixed account, which the demo seed wrote, in its own app only, with
// no password: a console session has MFA complete, a portal session needs
// none. The account must be at a .example address, which no sign-up or
// invitation can ever verify, active, and hold nothing but a password: no
// authenticator, passkey or SSO link. The sign-in is recorded as any other.

import { sessionContext } from '@pixel-scientists/db';
import {
  demoPersonas,
  listDemoPersonas,
  signInAsDemoPersona,
  type DemoPersona,
} from '@pixel-scientists/domain/auth';
import type { App } from '@pixel-scientists/domain/platform';

import { ApiError } from '../problems.ts';
import { route, type Route } from '../routes/register.ts';
import { factorsOf } from './authenticators/guard.ts';
import { hashToken, sessionCookie } from './cookies.ts';
import { copyAuthEvent, recordAuthEvent } from './events.ts';
import { plainAddress } from './limits.ts';
import { sessionBody, type RouteDependencies } from './routes.ts';
import { issueSession, lockUser } from './sessions.ts';
import { joinAsApplicant } from './sign-in.ts';
import { appOf, tenantOf } from './sign-up.ts';
import type { AuthTables } from './tables.ts';

/** The only domain a persona's address may be at: reserved, so no mail reaches it (RFC 2606). */
const RESERVED_DOMAIN = /\.example$/;

const NO_PERSONA = (): ApiError => new ApiError(404, undefined, { reason: 'unknown_persona' });

/** Where an app's root page is, where the demo shows its personas. */
function startOf(deps: RouteDependencies, app: App): string {
  const prefix = app === 'console' ? (deps.settings.consolePathPrefix ?? '') : '';
  return `${deps.settings.origins[app]}${prefix}/`;
}

export function demoRoutes(deps: RouteDependencies): Route[] {
  const users = deps.auth.$extendTables<AuthTables>();

  return [
    route(listDemoPersonas, () =>
      Promise.resolve({
        personas: demoPersonas.map(({ id, app, tenant, path, name, title, summary }) => ({
          id,
          app,
          tenant,
          path,
          name,
          title,
          summary,
          start: startOf(deps, app),
        })),
      }),
    ),

    route(signInAsDemoPersona, async ({ context, input }) => {
      const { requestId } = context;
      const app = appOf(context);
      const persona: DemoPersona | undefined = demoPersonas.find(
        ({ id }) => id === input.body.persona,
      );
      if (persona === undefined || persona.app !== app) throw NO_PERSONA();
      if (!RESERVED_DOMAIN.test(persona.email)) throw NO_PERSONA();
      const tenant = await tenantOf(deps.auth, persona.tenant);
      const { ip: address, userAgent } = deps.client(requestId);
      const ip = plainAddress(address);

      const account = await users
        .selectFrom('auth.user')
        .select(['id', 'status', 'email_verified'])
        .where('email', '=', persona.email)
        .executeTakeFirst();
      if (account === undefined || account.status !== 'active' || !account.email_verified) {
        throw NO_PERSONA();
      }
      const userId = account.id;

      const issued = await deps.auth.transaction().execute(async (trx) => {
        if (!(await lockUser(trx, userId, 'share'))) return undefined;
        const others = await trx
          .$extendTables<AuthTables>()
          .selectFrom('auth.account')
          .select('provider_id')
          .where('user_id', '=', userId)
          .where('provider_id', '<>', 'credential')
          .executeTakeFirst();
        if (others !== undefined || (await factorsOf(trx, userId)).length > 0) return undefined;
        return {
          token: await issueSession(trx, {
            userId,
            app,
            tenantId: tenant.id,
            mfa: app === 'console' ? 'complete' : 'not_required',
            reauthenticated: true,
            ip,
            ...(userAgent === undefined ? {} : { userAgent }),
          }),
          event: await recordAuthEvent(trx, 'sign_in_succeeded', {
            requestId,
            userId,
            tenant: tenant.id,
            ip,
            reason: 'demo_persona',
          }),
        };
      });
      if (issued === undefined) throw NO_PERSONA();

      const tokenHash = hashToken(issued.token);
      const session = await sessionContext(deps.api, tokenHash);
      if (session === undefined) throw new Error('The new session could not be read.');
      // An applicant erased in the demo starts afresh, as one who signs in with a password does.
      if (app === 'portal') await joinAsApplicant(deps, session.tenant, userId, requestId);
      await copyAuthEvent(deps, issued.event, session.tenant);
      deps.setHeader(requestId, 'set-cookie', sessionCookie(app, issued.token));
      return sessionBody(deps.api, {
        userId,
        email: persona.email,
        app,
        tenant: session.tenant,
        mfa: session.mfaState === 'not_required' ? 'not_required' : 'complete',
        expiresAt: session.expiresAt,
        reauthenticatedAt: session.reauthenticatedAt,
        tokenHash,
      });
    }),
  ];
}
