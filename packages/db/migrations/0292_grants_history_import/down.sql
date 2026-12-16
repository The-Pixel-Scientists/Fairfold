-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0292, down: removes history imports. Refuses while any
-- application loaded from history remains, since its legacy form version and
-- route have nowhere to go.

DROP TABLE grants.history_row;
DROP FUNCTION grants.keep_loaded_history_row();
DROP TABLE grants.history_payment;
DROP TABLE grants.history_form;
DROP TABLE grants.history_import;

DROP TRIGGER check_decision_insert ON grants.decision;
DROP FUNCTION grants.check_decision_insert();
REVOKE INSERT (recorded_at, released_at, released_by) ON grants.decision FROM app_api;

CREATE OR REPLACE FUNCTION grants.keep_application_route()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'draft'
     AND (NEW.submission_route, NEW.submitted_by) IS DISTINCT FROM
         (OLD.submission_route, OLD.submitted_by) THEN
    RAISE EXCEPTION 'The submission route of a submitted application never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
DROP TRIGGER check_application_insert ON grants.application;
DROP FUNCTION grants.check_application_insert();
REVOKE INSERT (status, submitted_at, withdrawn_at, stage_id, submission_route, external_reference,
               answers)
  ON grants.application FROM app_api;
ALTER TABLE grants.application
  DROP CONSTRAINT application_imported,
  DROP CONSTRAINT application_submission_route,
  ADD CONSTRAINT application_submission_route CHECK (submission_route IN ('portal', 'assisted'));

CREATE OR REPLACE FUNCTION grants.check_application_form()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM FROM grants.form_version f
    WHERE f.tenant_id = NEW.tenant_id AND f.round_id = NEW.round_id
      AND f.id = NEW.form_version_id AND f.status = 'published';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An application pins a published form version only.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;

REVOKE INSERT (status) ON grants.form_version FROM app_api;
ALTER TABLE grants.form_version
  DROP CONSTRAINT form_version_status_check,
  ADD CONSTRAINT form_version_status_check CHECK (status IN ('draft', 'published'));
