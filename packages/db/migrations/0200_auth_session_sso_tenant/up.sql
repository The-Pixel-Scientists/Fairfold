-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0200: a session that a funder's single sign-on vouched for
-- (ADR 0010) keeps that funder. Its provider took the password's place, and
-- may have counted for MFA too, only for that funder, so the session may not
-- move to the same person's membership at another funder. The check holds
-- whatever the code does: such a session is only ever active in its own
-- funder. To work at another funder, the person signs in there.

ALTER TABLE auth.session
  ADD COLUMN sso_tenant_id uuid REFERENCES app.tenant (id) ON DELETE RESTRICT,
  ADD CONSTRAINT session_sso_tenant
    CHECK (sso_tenant_id IS NULL OR sso_tenant_id = active_tenant_id);

GRANT INSERT (sso_tenant_id) ON auth.session TO app_auth;
