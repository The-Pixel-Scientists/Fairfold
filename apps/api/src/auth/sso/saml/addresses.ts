// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The two addresses a funder registers with its SAML provider. Each provider
// has its own, so an answer meant for one funder or provider names another's
// audience and is refused (ADR 0010, SSO).

import { apiBasePath } from '@pixel-scientists/domain/api';

/** Our side of a provider: what the administrator registers with it. */
export function samlAddressesFor(
  consoleBase: string,
  slug: string,
  providerId: string,
): { readonly entityId: string; readonly acsUrl: string } {
  const entityId = `${consoleBase}${apiBasePath}/auth/tenants/${slug}/sso/saml/${providerId}`;
  return { entityId, acsUrl: `${entityId}/acs` };
}
