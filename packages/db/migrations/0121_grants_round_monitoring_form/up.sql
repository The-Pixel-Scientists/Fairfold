-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0121, up: the form version a round uses for equality monitoring
-- (ADR 0032), apart from its application form, or none. The key pins one of
-- the round's own form versions in the round's tenant (rule 7). Only a
-- published version may be chosen, and a published version never changes or
-- goes away. Whether its questions are a monitoring form is the domain's
-- check (monitoringDefinitionProblems()), which the schema cannot make.
--
-- app_api, which already changes rounds, may update the column; no other
-- role gains a right. Rounds keep their row-level security and policies.

ALTER TABLE grants.round
  ADD COLUMN monitoring_form_version_id uuid,
  ADD CONSTRAINT round_monitoring_form
    FOREIGN KEY (tenant_id, id, monitoring_form_version_id)
    REFERENCES grants.form_version (tenant_id, round_id, id) ON DELETE RESTRICT;

-- Runs after the row-level security checks and the key, and reads as the
-- caller, under its row-level security.
CREATE FUNCTION grants.check_round_monitoring_form()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM FROM grants.form_version f
    WHERE f.tenant_id = NEW.tenant_id AND f.round_id = NEW.id
      AND f.id = NEW.monitoring_form_version_id AND f.status = 'published';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A round''s monitoring form is one of its published form versions.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER check_round_monitoring_form
  AFTER INSERT OR UPDATE OF monitoring_form_version_id ON grants.round
  FOR EACH ROW WHEN (NEW.monitoring_form_version_id IS NOT NULL)
  EXECUTE FUNCTION grants.check_round_monitoring_form();

GRANT UPDATE (monitoring_form_version_id) ON grants.round TO app_api;
