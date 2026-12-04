-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0114, up: forms.public_form(slug, form_id, form_version_id), the
-- approved definer function behind reading an anonymous form before it is
-- answered (B16-01, ADR 0036, ADR 0019). It sets no tenant and resolves the
-- tenant from the slug inside itself, as forms.submit_public_response does.
-- Its owner, made by the roles script (version 6), reads only the columns
-- below, through one SELECT policy per table that names it alone; every app
-- role's policy is unchanged. Reading a published form's public fields is
-- not a sensitive read, so it writes no audit event; the public routes' rate
-- limits guard it.
--
-- It answers ok only for an active tenant with forms switched on, and the
-- form looked up by that tenant's id and the form id together, taking
-- anonymous answers, not archived, open now and with its latest published
-- version published for anonymous answers: the same checks, in the same
-- terms, as forms.submit_public_response. With no version id it returns
-- that latest version; with one, that version if it is a published version
-- of this form for anonymous answers, and otherwise form_changed. Every
-- other case (unknown slug, suspended tenant, forms off, unknown or other
-- tenant's form, signed-in only, archived, closed, not yet open, draft or
-- never published) is one row with code not_found and nothing else set.
-- It returns the form's title, description and confirmation message and
-- the version's id and definition, never a tenant id or any other column.
-- The slug is compared exactly.
CREATE FUNCTION forms.public_form(
  slug text, form_id uuid, form_version_id uuid,
  OUT code text, OUT form_id uuid, OUT form_version_id uuid, OUT title text,
  OUT description text, OUT confirmation_message text, OUT definition jsonb)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH open_form AS (
    SELECT f.tenant_id, f.id, f.title, f.description, f.confirmation_message
      FROM app.tenant AS t
      JOIN app.tenant_module AS m ON m.tenant_id = t.id
      JOIN forms.form AS f ON f.tenant_id = t.id
     WHERE t.slug = public_form.slug AND t.status = 'active'
       AND m.module = 'forms' AND m.enabled
       AND f.id = public_form.form_id
       AND f.respondents IN ('anonymous', 'both') AND f.archived_at IS NULL
       AND (f.opens_at IS NULL OR f.opens_at <= pg_catalog.now())
       AND (f.closes_at IS NULL OR f.closes_at > pg_catalog.now())
       AND (SELECT v.respondents FROM forms.form_version AS v
             WHERE v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.status = 'published'
             ORDER BY v.version DESC LIMIT 1) IN ('anonymous', 'both')),
  answered AS (
    SELECT f.id AS form_id, v.id AS form_version_id, f.title, f.description,
           f.confirmation_message, v.definition
      FROM open_form AS f
      JOIN forms.form_version AS v ON v.tenant_id = f.tenant_id AND v.form_id = f.id
     WHERE v.status = 'published' AND v.respondents IN ('anonymous', 'both')
       AND (public_form.form_version_id IS NULL OR v.id = public_form.form_version_id)
     ORDER BY v.version DESC
     LIMIT 1)
  SELECT CASE WHEN a.form_id IS NOT NULL THEN 'ok'
              WHEN EXISTS (SELECT FROM open_form) THEN 'form_changed'
              ELSE 'not_found' END,
         a.form_id, a.form_version_id, a.title, a.description, a.confirmation_message,
         a.definition
    FROM (SELECT) AS one
    LEFT JOIN answered AS a ON true;
END;

GRANT USAGE ON SCHEMA app, forms TO owner_forms_public_form;
GRANT SELECT (id, slug, status) ON app.tenant TO owner_forms_public_form;
GRANT SELECT (tenant_id, module, enabled) ON app.tenant_module TO owner_forms_public_form;
GRANT SELECT (tenant_id, id, title, description, respondents, opens_at, closes_at,
              confirmation_message, archived_at)
   ON forms.form TO owner_forms_public_form;
GRANT SELECT (tenant_id, id, form_id, version, status, respondents, definition)
   ON forms.form_version TO owner_forms_public_form;
CREATE POLICY public_form_select ON app.tenant FOR SELECT
  TO owner_forms_public_form USING (true);
CREATE POLICY public_form_select ON app.tenant_module FOR SELECT
  TO owner_forms_public_form USING (true);
CREATE POLICY public_form_select ON forms.form FOR SELECT
  TO owner_forms_public_form USING (true);
CREATE POLICY public_form_select ON forms.form_version FOR SELECT
  TO owner_forms_public_form USING (true);

REVOKE ALL ON FUNCTION forms.public_form(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forms.public_form(text, uuid, uuid) TO app_api;
GRANT CREATE ON SCHEMA forms TO owner_forms_public_form;
ALTER FUNCTION forms.public_form(text, uuid, uuid) OWNER TO owner_forms_public_form;
REVOKE CREATE ON SCHEMA forms FROM owner_forms_public_form;
