// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signing in to the console through a funder's own SAML provider (ADR 0010,
// SSO), when the operator has switched SAML on. The start, in ../routes.ts,
// sends the browser to the provider with a request of ours; a provider can
// never start a sign-in itself.
//
// The provider's answer is posted to the ACS route, the one route that takes
// a POST from another site. It takes the request record once, checks it
// names the URL's tenant and provider, checks the answer (response.ts),
// refuses an assertion already used, and sends the browser on with a handle.
// It signs nobody in and sets no cookie. The completion route takes the
// handle in the browser that started, and only then does finish.ts decide
// who the answer names and give them a session.

import { createPrivateKey } from 'node:crypto';

import { withTenant, type Transaction } from '@pixel-scientists/db';
import { apiBasePath } from '@pixel-scientists/domain/api';
import { completeSaml, samlAcs } from '@pixel-scientists/domain/auth';

import { signInTenant } from '../../../../../../packages/db/src/sign-in-tenant.ts';
import { ApiError } from '../../../problems.ts';
import { route, type Route } from '../../../routes/register.ts';
import { plainAddress } from '../../limits.ts';
import type { RouteDependencies } from '../../routes.ts';
import { appOf } from '../../sign-up.ts';
import {
  asSso,
  completeSignIn,
  refuseSignIn,
  SignInRefused,
  STEP_UP_AUTH_AGE,
  type Begun,
  type Finish,
  type SsoStart,
} from '../finish.ts';
import { readBrowser } from '../oidc/flow.ts';
import { openSecret, type SsoSecretKeys } from '../secrets.ts';
import { samlAddressesFor } from './addresses.ts';
import { saveCompletion, saveRequest, takeCompletion, takeRequest, useAssertion } from './flow.ts';
import { authnRequestUrl } from './request.ts';
import { SamlRefused, verifySamlResponse, type SamlClaims } from './response.ts';

export interface SamlRouteDependencies extends RouteDependencies {
  readonly keys: SsoSecretKeys;
  /** The console's address, with its path prefix on a single host. */
  readonly consoleBase: string;
}

const providerFor = (trx: Transaction<unknown>, providerId: string) =>
  asSso(trx)
    .selectFrom('auth.sso_provider')
    .select([
      'id',
      'entity_id',
      'sso_url',
      'certificates',
      'mfa_contexts',
      'sp_private_key',
      'key_version',
    ])
    .where('id', '=', providerId)
    .where('kind', '=', 'saml')
    .executeTakeFirst();

/** Keep a new request and answer where it goes, or undefined when the provider is not SAML. */
export async function beginSaml(
  deps: SamlRouteDependencies,
  trx: Transaction<unknown>,
  { tenant, slug, providerId, stepUp }: SsoStart,
): Promise<Begun | undefined> {
  const provider = await providerFor(trx, providerId);
  if (typeof provider?.sso_url !== 'string') return undefined;
  const { sp_private_key: sealed, key_version: version } = provider;
  const flow = await saveRequest(trx, {
    tenantId: tenant,
    providerId,
    ...(stepUp === undefined ? {} : { stepUp }),
  });
  const ours = samlAddressesFor(deps.consoleBase, slug, providerId);
  return {
    browser: flow.browser,
    url: authnRequestUrl({
      requestId: flow.requestId,
      relayState: flow.relayState,
      ssoUrl: provider.sso_url,
      spEntityId: ours.entityId,
      acsUrl: ours.acsUrl,
      forceAuthn: stepUp !== undefined,
      now: new Date(),
      ...(sealed === null || version === null
        ? {}
        : {
            signingKey: createPrivateKey(
              openSecret(
                deps.keys,
                { column: 'sp_private_key', providerId, tenantId: tenant },
                sealed,
                version,
              ),
            ),
          }),
    }),
  };
}

export function samlRoutes(deps: SamlRouteDependencies): Route[] {
  /** The request's funder, or a 404 when SAML is off, the host is not the console or no funder has the name. */
  async function finishFor(
    context: Parameters<typeof appOf>[0] & { readonly requestId: string },
    slug: string,
  ): Promise<{ readonly at: Finish; readonly cookie: string | undefined }> {
    if (!deps.settings.saml) throw new ApiError(404, undefined, { reason: 'saml_off' });
    const tenant = appOf(context) === 'console' ? await signInTenant(deps.auth, slug) : undefined;
    if (tenant === undefined) throw new ApiError(404, undefined, { reason: 'unknown_tenant' });
    const client = deps.client(context.requestId);
    return {
      at: {
        requestId: context.requestId,
        tenant,
        slug,
        ip: plainAddress(client.ip),
        userAgent: client.userAgent,
      },
      cookie: client.cookie,
    };
  }

  /** Run `work`; a refusal is recorded and ends on the failure page. */
  async function orRefuse(at: Finish, work: () => Promise<void>): Promise<undefined> {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof SignInRefused)) throw error;
      await refuseSignIn(deps, at, error);
    }
    return undefined;
  }

  return [
    route(samlAcs, async ({ context, input }) => {
      const { slug, providerId } = input.params;
      const { SAMLResponse: posted, RelayState: relayState } = input.body;
      const { at } = await finishFor(context, slug);
      return orRefuse(at, async () => {
        // A provider that starts a sign-in itself sends no RelayState, read as empty, or one of its own.
        if (relayState === '') throw new SignInRefused('not_started_here', 'saml_unasked');
        const taken = await deps.auth.transaction().execute((trx) => takeRequest(trx, relayState));
        if (!taken.found) throw new SignInRefused('not_started_here', 'saml_request_unknown');
        if (taken.expired) throw new SignInRefused('expired', 'saml_request_expired');
        const { record } = taken;
        if (record.tenantId !== at.tenant || record.providerId !== providerId) {
          throw new SignInRefused('refused', 'saml_request_mismatch');
        }

        const provider = await withTenant(deps.auth, at.tenant, (trx) =>
          providerFor(trx, providerId),
        );
        if (typeof provider?.entity_id !== 'string')
          throw new SignInRefused('refused', 'provider_gone');
        const ours = samlAddressesFor(deps.consoleBase, slug, providerId);
        let claims: SamlClaims;
        try {
          claims = verifySamlResponse(posted, {
            issuer: provider.entity_id,
            certificates: provider.certificates ?? [],
            audience: ours.entityId,
            acsUrl: ours.acsUrl,
            requestId: record.requestId,
            now: new Date(),
            ...(record.stepUp === undefined ? {} : { maxAuthAge: STEP_UP_AUTH_AGE }),
          });
        } catch (error) {
          if (!(error instanceof SamlRefused)) throw error;
          throw new SignInRefused(
            error.reason === 'status_refused' ? 'provider_refused' : 'token_refused',
            `saml_${error.reason}`,
          );
        }
        const { email, authnContext } = claims;
        const handle = await withTenant(deps.auth, at.tenant, async (trx) => {
          const fresh = await useAssertion(
            trx,
            at.tenant,
            providerId,
            claims.assertionId,
            claims.expiresAt,
          );
          if (!fresh) return undefined;
          if (email === undefined) return null;
          return saveCompletion(trx, record.browser, {
            tenantId: at.tenant,
            providerId,
            subject: claims.subject,
            email,
            asserted:
              authnContext !== undefined && (provider.mfa_contexts ?? []).includes(authnContext),
            ...(record.stepUp === undefined ? {} : { stepUp: record.stepUp }),
          });
        });
        if (handle === undefined) throw new SignInRefused('token_refused', 'saml_replayed');
        if (handle === null) throw new SignInRefused('email_missing');
        deps.setHeader(
          at.requestId,
          'location',
          `${deps.consoleBase}${apiBasePath}/auth/tenants/${slug}/sso/saml/complete?handle=${handle}`,
        );
      });
    }),

    route(completeSaml, async ({ context, input }) => {
      const { slug } = input.params;
      const { at, cookie } = await finishFor(context, slug);
      return orRefuse(at, async () => {
        const browser = readBrowser(cookie);
        if (browser === undefined) throw new SignInRefused('expired', 'browser_cookie_missing');
        const taken = await deps.auth
          .transaction()
          .execute((trx) => takeCompletion(trx, input.query.handle, browser));
        if (!taken.found) throw new SignInRefused('expired', 'saml_handle_unknown');
        if (taken.expired) throw new SignInRefused('expired', 'saml_handle_expired');
        const { tenantId, ...who } = taken.record;
        if (tenantId !== at.tenant) throw new SignInRefused('refused', 'saml_handle_mismatch');
        const { stepUp, ...rest } = who;
        await completeSignIn(deps, at, { ...rest, ...(stepUp === undefined ? {} : { stepUp }) });
      });
    }),
  ];
}
