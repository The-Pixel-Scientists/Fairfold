-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0412, up: volunteers.public_roles(slug), the approved definer
-- function behind reading a tenant's open volunteering roles before sign-in
-- (ADR 0076, ADR 0035, ADR 0019). Like grants.public_open_rounds(), it sets
-- no tenant and resolves the tenant from the slug inside itself. Its owner
-- reads only the columns below, through one SELECT policy per table that
-- names it alone. The columns it returns are the public fields of
-- modules/volunteers/src/contracts/public.ts and nothing else: no member, no
-- volunteer and no count of either. Reading public fields is not a sensitive
-- read, so it writes no audit event; the public route's rate limit guards it.

-- A role is shown while it is open and its closing day has not passed. A day
-- is the organisation's own, in its time zone. Rows only for an active tenant
-- with the tool on by an explicit row (ADR 0024), soonest to close first, at
-- most 200. Every not-found case returns no rows and raises nothing.
CREATE FUNCTION volunteers.public_roles(slug text)
  RETURNS TABLE (
    role_id uuid,
    title text,
    summary text,
    description text,
    place text,
    commitment text,
    closes_on date,
    opened_at timestamptz,
    intro text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT r.id, r.title, r.summary, r.description, r.place, r.commitment, r.closes_on, r.opened_at,
         COALESCE(s.intro, '')
    FROM app.tenant AS t
    JOIN app.tenant_module AS m ON m.tenant_id = t.id
    JOIN volunteers.role AS r ON r.tenant_id = t.id
    LEFT JOIN volunteers.setting AS s ON s.tenant_id = t.id
   WHERE t.slug = public_roles.slug AND t.status = 'active'
     AND m.module = 'volunteers' AND m.enabled
     AND r.status = 'open'
     AND (r.closes_on IS NULL
          OR r.closes_on >= (pg_catalog.now() AT TIME ZONE t.timezone)::date)
   ORDER BY r.closes_on NULLS LAST, r.title, r.id
   LIMIT 200;
END;

GRANT USAGE ON SCHEMA app, volunteers TO owner_volunteers_public_roles;
GRANT SELECT (id, slug, status, timezone) ON app.tenant TO owner_volunteers_public_roles;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_volunteers_public_roles;
GRANT SELECT (tenant_id, id, title, summary, description, place, commitment, status, closes_on,
              opened_at)
   ON volunteers.role TO owner_volunteers_public_roles;
GRANT SELECT (tenant_id, intro) ON volunteers.setting TO owner_volunteers_public_roles;
CREATE POLICY public_roles_select ON app.tenant FOR SELECT
  TO owner_volunteers_public_roles USING (true);
CREATE POLICY public_roles_select ON app.tenant_module FOR SELECT
  TO owner_volunteers_public_roles USING (true);
CREATE POLICY public_roles_select ON volunteers.role FOR SELECT
  TO owner_volunteers_public_roles USING (true);
CREATE POLICY public_roles_select ON volunteers.setting FOR SELECT
  TO owner_volunteers_public_roles USING (true);

REVOKE ALL ON FUNCTION volunteers.public_roles(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION volunteers.public_roles(text) TO app_api;
GRANT CREATE ON SCHEMA volunteers TO owner_volunteers_public_roles;
ALTER FUNCTION volunteers.public_roles(text) OWNER TO owner_volunteers_public_roles;
REVOKE CREATE ON SCHEMA volunteers FROM owner_volunteers_public_roles;
