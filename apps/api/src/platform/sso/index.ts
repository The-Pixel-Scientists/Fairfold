// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The console's single sign-on settings (ADR 0010, SSO): a funder's OIDC
// and SAML providers and the email domains each may sign in. The policy checks
// platform.sso.manage, and step-up for each change, before these run; the
// auth module does the work as app_auth (Auth['sso']), and these record
// the audit event in the request's own transaction. No event holds a
// secret.

import {
  addSsoDomain,
  addSsoProvider,
  changeSsoProvider,
  getSsoProvider,
  listSsoProviders,
  readSamlMetadata,
  removeSsoDomain,
  removeSsoProvider,
  verifySsoDomain,
} from '@pixel-scientists/domain/auth';

import type { SsoAdmin, SsoTenant } from '../../auth/index.ts';
import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import { route, type Route } from '../../routes/register.ts';
import { takeTurns, type LastChange } from '../../routes/stale.ts';
import type { MemberContext } from '../../context.ts';

/** What the SSO routes need of the auth module. */
export type SsoAuth = { readonly sso: SsoAdmin };

/** The session's tenant, with its slug for the addresses the provider needs. */
async function tenantOf(tx: TenantTransaction, context: MemberContext): Promise<SsoTenant> {
  const row = await tx
    .$extendTables<{ 'app.tenant': { id: string; slug: string } }>()
    .selectFrom('app.tenant')
    .select('slug')
    .where('id', '=', context.session.tenant)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
  return { id: context.session.tenant, slug: row.slug };
}

/**
 * The change is made as app_auth, in a transaction of its own, so a lock on
 * the provider itself would stop it. Saves of one provider take turns on a
 * lock named after it instead.
 */
const providerChange = (sso: SsoAdmin): { lastChange: LastChange } => ({
  lastChange: async (tx, { providerId = '' }) => {
    const tenant = await takeTurns(tx, `sso_provider:${providerId}`);
    return sso.lastChange(tenant, providerId);
  },
});

/** The id a replayed creation recorded; a creation that recorded none answers as missing. */
const created = (id: string | null): string => {
  if (id === null) throw new ApiError(404, undefined, { reason: 'not_found' });
  return id;
};

export function ssoAdminRoutes(auth: SsoAuth): readonly Route[] {
  const { sso } = auth;
  return [
    route(listSsoProviders, async ({ tx, context }) => sso.list(await tenantOf(tx, context))),

    route(readSamlMetadata, ({ input }) => Promise.resolve(sso.readMetadata(input.body.metadata))),

    route(getSsoProvider, async ({ tx, context, input }) =>
      sso.read(await tenantOf(tx, context), input.params.providerId),
    ),

    route(
      addSsoProvider,
      async ({ tx, context, input }) => {
        const done = await sso.add(await tenantOf(tx, context), context.membership.id, input.body);
        await context.audit.record({
          action: 'platform.sso.provider_added',
          entityId: done.value.id,
          changes: {
            'auth.sso_provider.kind': { after: done.value.kind },
            'auth.sso_provider.name': { after: done.name },
          },
        });
        return done.value;
      },
      {
        replay: async ({ tx, context, id }) => sso.read(await tenantOf(tx, context), created(id)),
      },
    ),

    route(
      changeSsoProvider,
      async ({ tx, context, input }) => {
        const done = await sso.change(
          await tenantOf(tx, context),
          context.membership.id,
          input.params.providerId,
          input.body,
        );
        await context.audit.record({
          action: 'platform.sso.provider_changed',
          entityId: done.value.id,
          // A column that holds a secret by name alone; the name always, to say which one.
          changes: {
            'auth.sso_provider.name': { after: done.name },
            ...Object.fromEntries(
              done.changed.map(
                (column) => [`auth.sso_provider.${column}`, done.values?.[column] ?? {}] as const,
              ),
            ),
          },
        });
        return done.value;
      },
      providerChange(sso),
    ),

    route(removeSsoProvider, async ({ tx, context, input }) => {
      const done = await sso.remove(await tenantOf(tx, context), input.params.providerId);
      await context.audit.record({
        action: 'platform.sso.provider_removed',
        entityId: input.params.providerId,
        changes: { 'auth.sso_provider.name': { before: done.name } },
      });
      return undefined;
    }),

    route(
      addSsoDomain,
      async ({ tx, context, input }) => {
        const done = await sso.addDomain(
          await tenantOf(tx, context),
          context.membership.id,
          input.params.providerId,
          input.body.domain,
        );
        await context.audit.record({
          action: 'platform.sso.domain_added',
          entityId: done.value.id,
          changes: { 'auth.sso_domain.domain': { after: done.name } },
        });
        return done.value;
      },
      {
        // The DNS record holds the claim's token, so a replay answers it again from the provider's read.
        replay: async ({ tx, context, input, id }) =>
          sso.domainRecord(await tenantOf(tx, context), input.params.providerId, created(id)),
      },
    ),

    route(verifySsoDomain, async ({ tx, context, input }) => {
      const done = await sso.verifyDomain(
        await tenantOf(tx, context),
        context.membership.id,
        input.params.providerId,
        input.params.domainId,
      );
      await context.audit.record({
        action: 'platform.sso.domain_verified',
        entityId: done.value.id,
        changes: { 'auth.sso_domain.domain': { after: done.name } },
      });
      return done.value;
    }),

    route(removeSsoDomain, async ({ tx, context, input }) => {
      const done = await sso.removeDomain(
        await tenantOf(tx, context),
        input.params.providerId,
        input.params.domainId,
      );
      await context.audit.record({
        action: 'platform.sso.domain_removed',
        entityId: input.params.domainId,
        changes: { 'auth.sso_domain.domain': { before: done.name } },
      });
      return undefined;
    }),
  ];
}
