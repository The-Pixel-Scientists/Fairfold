// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The columns single sign-on reads and writes (migration 0027), as app_auth
// inside withTenant(): providers, their email domains, used
// SAML assertion ids, and the SSO identities auth.account holds beside
// credential accounts.

import type { Generated } from '@pixel-scientists/db';

export type SsoTables = {
  'auth.sso_provider': {
    tenant_id: string;
    id: string;
    kind: 'oidc' | 'saml';
    name: string;
    issuer: string | null;
    client_id: string | null;
    client_secret: Buffer | null;
    authorization_endpoint: string | null;
    token_endpoint: string | null;
    jwks_uri: string | null;
    userinfo_endpoint: string | null;
    mfa_amr: string[] | null;
    mfa_acr: string[] | null;
    entity_id: string | null;
    sso_url: string | null;
    certificates: string[] | null;
    sp_certificate: string | null;
    sp_private_key: Buffer | null;
    mfa_contexts: string[] | null;
    key_version: number | null;
    created_by: string;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'auth.sso_domain': {
    tenant_id: string;
    id: Generated<string>;
    provider_id: string;
    domain: string;
    dns_token: string;
    state: Generated<'pending' | 'verified'>;
    verified_at: Date | null;
    created_by: string;
    updated_by: string;
  };
  /** Used assertion ids, kept until they expire. */
  'auth.saml_replay': {
    tenant_id: string;
    id: Generated<string>;
    provider_id: string;
    assertion_id: string;
    expires_at: Date;
  };
  /** An SSO identity: provider_id is the provider's id as text, account_id the subject. */
  'auth.account': {
    id: Generated<string>;
    user_id: string;
    account_id: string;
    provider_id: string;
    tenant_id: Generated<string | null>;
  };
};
