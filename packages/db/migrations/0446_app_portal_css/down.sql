-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0446, down: portals go back to the look their tokens give them,
-- and any CSS a funder saved is lost.

DROP FUNCTION app.public_portal_css(text, uuid);
DROP POLICY public_portal_css_select ON app.tenant;
REVOKE SELECT (id, slug, status) ON app.tenant FROM owner_app_public_portal_css;
REVOKE USAGE ON SCHEMA app FROM owner_app_public_portal_css;

GRANT CREATE ON SCHEMA app TO owner_app_public_tenant;
SET LOCAL ROLE owner_app_public_tenant;

DROP FUNCTION app.public_tenant(text);

-- Migration 0403's definition.
CREATE FUNCTION app.public_tenant(slug text)
  RETURNS TABLE (id uuid, name text, brand_colour text, preset text, has_logo boolean,
                 tokens jsonb, formats text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, t.name, COALESCE(h.brand_colour, '#1b1d21'), COALESCE(h.preset, 'standard'),
         h.logo_type IS NOT NULL, h.tokens, t.formats
    FROM app.tenant AS t
    LEFT JOIN app.tenant_theme AS h ON h.tenant_id = t.id
   WHERE t.slug = public_tenant.slug AND t.status = 'active';
END;

REVOKE ALL ON FUNCTION app.public_tenant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_tenant(text) TO app_api, app_auth;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_public_tenant;

DROP TABLE app.portal_css;
