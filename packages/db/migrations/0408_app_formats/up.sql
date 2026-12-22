-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0408, up: whose number and date formats a funder uses (ADR 0064).
--
-- A tenant's formats, and a member's own where they differ, are the tag of a
-- country in the domain package's list, such as en-GB or de-CH. The list is
-- the application's: the table checks the shape alone, so adding a country
-- needs no migration, and a tag the code no longer offers reads as the
-- default. A membership's null follows the tenant. The worker reads the
-- tenant's, for the emails and documents it writes.

ALTER TABLE app.tenant
  ADD COLUMN formats text NOT NULL DEFAULT 'en-GB'
    CONSTRAINT tenant_formats CHECK (formats ~ '^[a-z]{2}-[A-Z]{2}$');
GRANT UPDATE (formats) ON app.tenant TO app_api;
GRANT SELECT (formats) ON app.tenant TO app_worker, owner_app_public_tenant;

ALTER TABLE app.membership
  ADD COLUMN formats text
    CONSTRAINT membership_formats CHECK (formats ~ '^[a-z]{2}-[A-Z]{2}$');
GRANT UPDATE (formats) ON app.membership TO app_api;
GRANT SELECT (formats) ON app.membership TO app_worker;

-- app.public_tenant() also returns them, so the portal's pages are right
-- before anyone signs in. Its result gains a column, which CREATE OR REPLACE
-- cannot do, so its owner drops it and creates it again from migration 0014's
-- definition (ADR 0023), then grants EXECUTE to the same roles. The owner
-- holds CREATE on the schema only for the replacement.
GRANT CREATE ON SCHEMA app TO owner_app_public_tenant;
SET LOCAL ROLE owner_app_public_tenant;

DROP FUNCTION app.public_tenant(text);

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
