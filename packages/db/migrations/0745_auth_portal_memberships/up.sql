-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0745, up: auth.session_memberships() gives a portal session the
-- portal roles of a colleague who was suspended or removed (#1199). Only
-- staff are suspended or removed by an administrator, and what they do in the
-- portal, as an applicant or a trustee, goes on. A removed membership of
-- portal roles alone ended with an erasure, so it gives nothing. A console
-- session still gets active memberships and nothing else. The function is
-- replaced as its owner (ADR 0023), so its owner and EXECUTE grants stay.

GRANT CREATE ON SCHEMA auth TO owner_auth_session_memberships;
SET LOCAL ROLE owner_auth_session_memberships;

CREATE OR REPLACE FUNCTION auth.session_memberships(token_hash bytea)
  RETURNS TABLE (membership_id uuid, tenant_id uuid, slug text, name text, roles text[])
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT m.id, t.id, t.slug, t.name,
         CASE WHEN m.status = 'active' THEN m.roles
              ELSE ARRAY(SELECT held FROM pg_catalog.unnest(m.roles) AS held
                          WHERE held IN ('applicant', 'trustee')) END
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
     AND (m.status = 'active'
          OR (s.app = 'portal'
              AND m.roles && ARRAY['applicant', 'trustee']
              AND NOT m.roles <@ ARRAY['applicant', 'trustee']))
     AND t.status = 'active'
   ORDER BY t.name, t.id;
END;

RESET ROLE;
REVOKE CREATE ON SCHEMA auth FROM owner_auth_session_memberships;
