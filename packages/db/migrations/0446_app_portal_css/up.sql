-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0446, up: a funder's own CSS for its portal (#146, ADR 0046).
--
-- app.portal_css holds the stylesheet exactly as the funder uploaded it: a
-- draft, which only its preview link shows, and the one the portal uses. It
-- is never served as stored. The API takes out what a funder's stylesheet
-- may not do each time it answers, so a stricter rule covers one saved
-- before it. A row stays once made, with both sides empty when the funder
-- takes its CSS down.

DO $check$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles
                 WHERE rolname = 'owner_app_public_portal_css' AND NOT rolcanlogin) THEN
    RAISE EXCEPTION 'Role owner_app_public_portal_css does not exist. Run roles script version 17 or later before migration 0446.';
  END IF;
END
$check$;

CREATE TABLE app.portal_css (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  css text CONSTRAINT portal_css_size CHECK (octet_length(css) BETWEEN 1 AND 65536),
  -- Whoever published it confirmed that the funder answers for the portal's accessibility.
  published_at timestamptz,
  published_by uuid,
  draft text CONSTRAINT portal_css_draft_size CHECK (octet_length(draft) BETWEEN 1 AND 65536),
  -- Part of the preview link, and new with each draft.
  draft_id uuid,
  drafted_at timestamptz,
  drafted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id),
  UNIQUE (tenant_id, id),
  CONSTRAINT portal_css_published CHECK (num_nulls(css, published_at, published_by) IN (0, 3)),
  CONSTRAINT portal_css_drafted CHECK (
    num_nulls(draft, draft_id, drafted_at, drafted_by) IN (0, 4)),
  FOREIGN KEY (tenant_id, published_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, drafted_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX portal_css_publisher ON app.portal_css (tenant_id, published_by);
CREATE INDEX portal_css_drafter ON app.portal_css (tenant_id, drafted_by);
SELECT app.enable_tenant_rls('app.portal_css');
CREATE TRIGGER set_created_at BEFORE INSERT ON app.portal_css
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.portal_css
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON app.portal_css AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);

GRANT SELECT,
  INSERT (tenant_id, css, published_at, published_by, draft, draft_id, drafted_at, drafted_by),
  UPDATE (css, published_at, published_by, draft, draft_id, drafted_at, drafted_by)
  ON app.portal_css TO app_api;

-- app.public_tenant() also says whether the portal has CSS of its own, so a
-- portal without any asks for none. Its result gains a column, which CREATE
-- OR REPLACE cannot do, so its owner drops it and creates it again from
-- migration 0403's definition (ADR 0023), then grants EXECUTE to the same
-- roles. The owner holds CREATE on the schema only for this.
GRANT SELECT (tenant_id, css) ON app.portal_css TO owner_app_public_tenant;
CREATE POLICY public_tenant_select ON app.portal_css FOR SELECT
  TO owner_app_public_tenant USING (true);

GRANT CREATE ON SCHEMA app TO owner_app_public_tenant;
SET LOCAL ROLE owner_app_public_tenant;

DROP FUNCTION app.public_tenant(text);

CREATE FUNCTION app.public_tenant(slug text)
  RETURNS TABLE (id uuid, name text, brand_colour text, preset text, has_logo boolean,
                 tokens jsonb, formats text, has_portal_css boolean)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT t.id, t.name, COALESCE(h.brand_colour, '#1b1d21'), COALESCE(h.preset, 'standard'),
         h.logo_type IS NOT NULL, h.tokens, t.formats, c.css IS NOT NULL
    FROM app.tenant AS t
    LEFT JOIN app.tenant_theme AS h ON h.tenant_id = t.id
    LEFT JOIN app.portal_css AS c ON c.tenant_id = t.id
   WHERE t.slug = public_tenant.slug AND t.status = 'active';
END;

REVOKE ALL ON FUNCTION app.public_tenant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_tenant(text) TO app_api, app_auth;

RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_public_tenant;

-- An active tenant's portal CSS by slug, as stored: the published sheet, or
-- with an id the draft that has it. No row when there is none, and
-- none for an unknown, suspended or malformed slug or an old draft's id.
CREATE FUNCTION app.public_portal_css(slug text, draft_id uuid)
  RETURNS TABLE (css text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT CASE WHEN public_portal_css.draft_id IS NULL THEN c.css ELSE c.draft END
    FROM app.tenant AS t
    JOIN app.portal_css AS c ON c.tenant_id = t.id
   WHERE t.slug = public_portal_css.slug AND t.status = 'active'
     AND CASE WHEN public_portal_css.draft_id IS NULL THEN c.css IS NOT NULL
              ELSE c.draft_id = public_portal_css.draft_id END;
END;

REVOKE ALL ON FUNCTION app.public_portal_css(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.public_portal_css(text, uuid) TO app_api;

-- Its own owner, with these rights and no others (ADR 0023).
GRANT USAGE ON SCHEMA app TO owner_app_public_portal_css;
GRANT SELECT (id, slug, status) ON app.tenant TO owner_app_public_portal_css;
GRANT SELECT (tenant_id, css, draft, draft_id) ON app.portal_css TO owner_app_public_portal_css;
CREATE POLICY public_portal_css_select ON app.tenant FOR SELECT
  TO owner_app_public_portal_css USING (true);
CREATE POLICY public_portal_css_select ON app.portal_css FOR SELECT
  TO owner_app_public_portal_css USING (true);

GRANT CREATE ON SCHEMA app TO owner_app_public_portal_css;
ALTER FUNCTION app.public_portal_css(text, uuid) OWNER TO owner_app_public_portal_css;
REVOKE CREATE ON SCHEMA app FROM owner_app_public_portal_css;
