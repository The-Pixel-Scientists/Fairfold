-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0408, down: every funder and member reads British formats again.

GRANT CREATE ON SCHEMA app TO owner_app_public_tenant;
SET LOCAL ROLE owner_app_public_tenant;

DROP FUNCTION app.public_tenant(text);

-- Migration 0014's definition.
CREATE FUNCTION app.public_tenant(slug text)
  RETURNS TABLE (id uuid, name text, brand_colour text, preset text, has_logo boolean,
                 tokens jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, t.name, COALESCE(h.brand_colour, '#1b1d21'), COALESCE(h.preset, 'standard'),
         h.logo_type IS NOT NULL, h.tokens
    FROM app.tenant AS t
    LEFT JOIN app.tenant_theme AS h ON h.tenant_id = t.id
   WHERE t.slug = public_tenant.slug AND t.status = 'active';
END;

REVOKE ALL ON FUNCTION app.public_tenant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_tenant(text) TO app_api, app_auth;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_public_tenant;

REVOKE SELECT (formats) ON app.membership FROM app_worker;
REVOKE UPDATE (formats) ON app.membership FROM app_api;
ALTER TABLE app.membership DROP COLUMN formats;

REVOKE SELECT (formats) ON app.tenant FROM app_worker, owner_app_public_tenant;
REVOKE UPDATE (formats) ON app.tenant FROM app_api;
ALTER TABLE app.tenant DROP COLUMN formats;
