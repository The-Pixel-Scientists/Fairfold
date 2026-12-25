// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The columns the auth module reads and writes (migrations 0002 to 0004,
// 0015, 0025, 0030, 0034 and 0038). The auth tables are reached as app_auth; the app
// tables as app_api, inside withTenant().

import type { Generated } from '@pixel-scientists/db';
import type { AuthEventCode } from '@pixel-scientists/domain/auth';
import type { App } from '@pixel-scientists/domain/platform';

import type { MfaState } from '../context.ts';

export type AuthTables = {
  'auth.user': {
    id: Generated<string>;
    email: string;
    email_verified: boolean;
    status: Generated<string>;
    two_factor_enabled: Generated<boolean>;
  };
  'auth.account': {
    user_id: string;
    account_id: string;
    provider_id: string;
    password: string;
    /** The breached-password check's state (password/policy.ts, migration 0034). */
    breach_check_pending_since: Date | null;
    password_breached_at: Date | null;
  };
  'auth.verification': { identifier: string; value: string; expires_at: Date };
  'auth.two_factor': {
    user_id: string;
    secret: string;
    verified: boolean;
    /** A bigint: written as a number, read as text. */
    last_used_step: string | number | null;
    /** The backup code set as HMACs (backup-codes/codes.ts, migration 0025). */
    backup_codes: string | null;
  };
  'auth.session': {
    user_id: string;
    token_hash: Buffer;
    app: App;
    active_tenant_id: string | null;
    mfa_state: MfaState;
    mfa_failures: Generated<number>;
    expires_at: Date;
    reauthenticated_at: Date | null;
    revoked_at: Date | null;
    ip_address: string;
    user_agent: string | null;
    /** The funder whose single sign-on vouched for the session, which it never leaves (migration 0200). */
    sso_tenant_id: Generated<string | null>;
  };
  'auth.audit_event': {
    id: Generated<string>;
    occurred_at: Generated<Date>;
    request_id: string;
    code: AuthEventCode;
    reason: string | null;
    user_id: string | null;
    tenant_id: string | null;
    identifier: string | null;
    ip_address: string | null;
    /** The event an `audit_copy_replayed` event replayed (migration 0038). */
    replayed_event_id: string | null;
  };
  'auth.passkey': {
    id: Generated<string>;
    user_id: string;
    name: string;
    created_at: Generated<Date>;
    last_used_at: Date | null;
  };
  'auth.audit_copy_pending': { auth_event_id: string; created_at: Generated<Date> };
  'auth.rate_limit': { scope: string; identifier: string | null };
};

export type TenantTables = {
  /** A funder's own permissions for its roles (migration 0199). */
  'app.tenant_role': { key: string; permissions: string[] };
  'app.membership': {
    id: Generated<string>;
    tenant_id: string;
    user_id: string;
    roles: string[];
    status: Generated<string>;
    created_by: string | null;
    updated_by: string | null;
    /** The member's own formats, a country's tag, or null to follow the tenant's. */
    formats: Generated<string | null>;
  };
  /** A member's calendar link, by its hash (migration 0475). */
  'app.calendar_feed': {
    id: Generated<string>;
    tenant_id: string;
    membership_id: string;
    app: App;
    token_hash: Buffer;
    created_at: Generated<Date>;
    last_read_at: Generated<Date | null>;
  };
  'app.invitation': {
    tenant_id: string;
    id: string;
    email: string;
    roles: string[];
    token_hash: Buffer;
    expires_at: Generated<Date>;
    status: Generated<'pending' | 'accepted' | 'revoked'>;
    accepted_membership_id: string | null;
    created_by: string | null;
    updated_by: string | null;
  };
  'app.tenant': {
    id: string;
    slug: string;
    name: string;
    status: string;
    timezone: string;
    base_currency: string;
    /** A country's tag: read it with formatCountryOf(). */
    formats: string;
    /** Unchecked jsonb: read it with readWording() before use. */
    wording: unknown;
    /** Unchecked jsonb: read it with readNavigation() before use. */
    navigation: unknown;
  };
  'app.tenant_module': { module: string; enabled: boolean };
};
