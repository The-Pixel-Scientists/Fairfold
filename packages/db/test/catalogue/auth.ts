// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the auth schema.

import type { SchemaCatalogue } from './index.ts';

export const auth: SchemaCatalogue = {
  executableBy: [
    // How the API learns about a session, without any grant in schema auth.
    ['auth.session_context(bytea)', ['app_api']],
    // A session's memberships, for switching tenant (ADR 0019).
    ['auth.session_memberships(bytea)', ['app_api']],
    // Finds the SSO secrets a key version sealed, for re-encryption (ADR 0010).
    ['auth.sso_providers_by_key_version(integer)', ['app_auth']],
    // A person's record follows the address their account signs in with (ADR 0017).
    ['auth.follow_email(uuid, uuid)', ['app_auth']],
  ],
  definerFunctions: [
    [
      'auth.follow_email(uuid, uuid)',
      {
        owner: 'owner_auth_follow_email',
        // The lock clause needs an UPDATE right on party.party, and the
        // UPDATE policy admits no new row.
        rights: [
          'USAGE on schema app',
          'USAGE on schema auth',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          // The erased-party guards on the person and their history run as it.
          'EXECUTE on function party.is_erased(uuid,uuid)',
          ...['id', 'email'].map((column) => `SELECT on column auth.user.${column}`),
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          'UPDATE on column party.party.updated_at',
          ...['tenant_id', 'id', 'email', 'user_id'].map(
            (column) => `SELECT on column party.person.${column}`,
          ),
          'UPDATE on column party.person.email',
          ...['tenant_id', 'party_id', 'party_kind', 'field_id', 'old_value', 'new_value'].map(
            (column) => `INSERT on column party.value_history.${column}`,
          ),
          ...['tenant_id', 'policy', 'days'].map(
            (column) => `SELECT on column app.retention_policy.${column}`,
          ),
          ...[
            'tenant_id',
            'request_id',
            'actor_kind',
            'action',
            'entity_type',
            'entity_id',
            'subject_party_id',
            'changes',
          ].map((column) => `INSERT on column app.audit_event.${column}`),
        ],
        policies: [
          'app.audit_event policy follow_email_insert',
          'app.retention_policy policy follow_email_select',
          'auth.user policy follow_email_select',
          'party.party policy follow_email_lock',
          'party.party policy follow_email_select',
          'party.person policy follow_email_select',
          'party.person policy follow_email_update',
          'party.value_history policy follow_email_insert',
        ],
      },
    ],
    [
      'auth.session_context(bytea)',
      {
        owner: 'owner_auth_session_context',
        rights: [
          'USAGE on schema auth',
          ...['id', 'status'].map((column) => `SELECT on column auth.user.${column}`),
          ...['user_id', 'password_breached_at'].map(
            (column) => `SELECT on column auth.account.${column}`,
          ),
          ...[
            'token_hash',
            'user_id',
            'active_tenant_id',
            'app',
            'mfa_state',
            'expires_at',
            'created_at',
            'last_seen_at',
            'reauthenticated_at',
            'revoked_at',
          ].map((column) => `SELECT on column auth.session.${column}`),
        ],
        policies: [
          'auth.account policy session_context_select',
          'auth.session policy session_context_select',
          'auth.user policy session_context_select',
        ],
      },
    ],
    [
      'auth.session_memberships(bytea)',
      {
        owner: 'owner_auth_session_memberships',
        rights: [
          'USAGE on schema app',
          'USAGE on schema auth',
          ...['id', 'status'].map((column) => `SELECT on column auth.user.${column}`),
          ...[
            'token_hash',
            'user_id',
            'app',
            'mfa_state',
            'expires_at',
            'created_at',
            'last_seen_at',
            'revoked_at',
          ].map((column) => `SELECT on column auth.session.${column}`),
          ...['id', 'tenant_id', 'user_id', 'roles', 'status'].map(
            (column) => `SELECT on column app.membership.${column}`,
          ),
          ...['id', 'slug', 'name', 'status'].map(
            (column) => `SELECT on column app.tenant.${column}`,
          ),
        ],
        policies: [
          'app.membership policy session_memberships_select',
          'app.tenant policy session_memberships_select',
          'auth.session policy session_memberships_select',
          'auth.user policy session_memberships_select',
        ],
      },
    ],
    [
      'auth.sso_providers_by_key_version(integer)',
      {
        owner: 'owner_auth_sso_providers_by_key_version',
        rights: [
          'USAGE on schema auth',
          ...['id', 'tenant_id', 'key_version'].map(
            (column) => `SELECT on column auth.sso_provider.${column}`,
          ),
        ],
        policies: ['auth.sso_provider policy sso_providers_by_key_version_select'],
      },
    ],
  ],
  nonTenantTables: (
    [
      [
        'auth.user',
        'An account belongs to one person and may hold memberships in several tenants.',
      ],
      ['auth.session', 'A session belongs to an account; its active tenant grants nothing alone.'],
      [
        'auth.account',
        "Credential accounts have no tenant, while SSO identities do; its policies are ADR 0003's named exception.",
      ],
      ['auth.verification', 'Emailed links come before any tenant is known.'],
      ['auth.two_factor', 'MFA belongs to the account, whatever the tenant.'],
      ['auth.rate_limit', 'Sign-in limits count identifiers and addresses, not tenants.'],
      [
        'auth.device',
        'A device cookie belongs to an account, whatever the tenant, and grants no tenant.',
      ],
      [
        'auth.passkey',
        'A passkey belongs to an account, whatever the tenant, and grants no tenant.',
      ],
      ['auth.audit_event', 'Some auth events have no tenant, such as a failed sign-in.'],
      ['auth.audit_copy_pending', 'It holds only an auth event id and a time.'],
    ] as const
  ).map(
    ([table, reason]) =>
      [
        table,
        `${reason} On ADR 0003's allowlist: only app_auth and the function owners have grants.`,
      ] as const,
  ),
  auditTables: ['auth.audit_event'],
  ownSchema: {
    role: 'app_auth',
    outside: [
      'USAGE on schema app',
      'EXECUTE on function app.current_tenant_id()',
      'EXECUTE on function app.public_tenant(text)',
    ],
  },
};
