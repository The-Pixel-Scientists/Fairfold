-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0412, down: remove volunteers.public_roles() and every right and
-- policy its owner was given. No row changes. The owner role stays: the
-- roles script, not a migration, creates and removes roles.

DROP FUNCTION volunteers.public_roles(text);
DROP POLICY public_roles_select ON volunteers.setting;
DROP POLICY public_roles_select ON volunteers.role;
DROP POLICY public_roles_select ON app.tenant_module;
DROP POLICY public_roles_select ON app.tenant;
REVOKE SELECT (tenant_id, intro) ON volunteers.setting FROM owner_volunteers_public_roles;
REVOKE SELECT (tenant_id, id, title, summary, description, place, commitment, status, closes_on,
               opened_at)
  ON volunteers.role FROM owner_volunteers_public_roles;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module
  FROM owner_volunteers_public_roles;
REVOKE SELECT (id, slug, status, timezone) ON app.tenant FROM owner_volunteers_public_roles;
REVOKE USAGE ON SCHEMA app, volunteers FROM owner_volunteers_public_roles;
