-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0745, down: auth.session_memberships() as migration 0006 made it.

GRANT CREATE ON SCHEMA auth TO owner_auth_session_memberships;
SET LOCAL ROLE owner_auth_session_memberships;

CREATE OR REPLACE FUNCTION auth.session_memberships(token_hash bytea)
  RETURNS TABLE (membership_id uuid, tenant_id uuid, slug text, name text, roles text[])
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT m.id, t.id, t.slug, t.name, m.roles
    FROM auth.session AS s
    JOIN auth."user" AS u ON u.id = s.user_id
    JOIN (VALUES ('console', interval '30 minutes', interval '12 hours'),
                 ('portal', interval '60 minutes', interval '24 hours'))
      AS a (app, idle, absolute) ON a.app = s.app
    JOIN app.membership AS m ON m.user_id = s.user_id
    JOIN app.tenant AS t ON t.id = m.tenant_id
   WHERE s.token_hash = session_memberships.token_hash
     AND s.revoked_at IS NULL
     AND s.mfa_state IN ('complete', 'not_required')
     AND u.status = 'active'
     AND LEAST(s.expires_at, s.created_at + a.absolute, s.last_seen_at + a.idle) > pg_catalog.now()
     AND m.status = 'active'
     AND t.status = 'active'
   ORDER BY t.name, t.id;
END;

RESET ROLE;
REVOKE CREATE ON SCHEMA auth FROM owner_auth_session_memberships;
