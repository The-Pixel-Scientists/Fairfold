-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0114, down: remove forms.public_form() and every right and
-- policy its owner was given. No row changes. migrator owns the schema, so
-- it may drop the function (ADR 0023). The owner role stays: the roles
-- script, not a migration, creates and removes roles.

DROP FUNCTION forms.public_form(text, uuid, uuid);
DROP POLICY public_form_select ON forms.form_version;
DROP POLICY public_form_select ON forms.form;
DROP POLICY public_form_select ON app.tenant_module;
DROP POLICY public_form_select ON app.tenant;
REVOKE SELECT (tenant_id, id, form_id, version, status, respondents, definition)
    ON forms.form_version FROM owner_forms_public_form;
REVOKE SELECT (tenant_id, id, title, description, respondents, opens_at, closes_at,
               confirmation_message, archived_at)
    ON forms.form FROM owner_forms_public_form;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM owner_forms_public_form;
REVOKE SELECT (id, slug, status) ON app.tenant FROM owner_forms_public_form;
REVOKE USAGE ON SCHEMA app, forms FROM owner_forms_public_form;
