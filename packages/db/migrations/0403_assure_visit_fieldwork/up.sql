-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0403, up: who is going on a monitoring visit, and the checklist
-- they fill in there (issue 374).
--
-- - assure.visit_member: the staff going on the visit. Each is a membership
--   of the tenant, never a person's record.
-- - assure.monitoring_visit.checklist_version_id and checklist_answers: a
--   visit may use one of the tenant's checklists, pinned to the version its
--   answers belong to (rule 7). Answers are keyed by item id as
--   assure.checklist_response holds them. A file answer is evidence.
-- - assure.visit_evidence.item_id: the checklist item a file answers, or
--   none.
--
-- The answers are about the organisation visited and may name people, so
-- erasing it replaces each short text with 'erased', beside the findings.

CREATE TABLE assure.visit_member (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT visit_member_once UNIQUE (tenant_id, visit_id, membership_id),
  FOREIGN KEY (tenant_id, visit_id)
    REFERENCES assure.monitoring_visit (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, membership_id)
    REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX visit_member_membership ON assure.visit_member (tenant_id, membership_id);
SELECT app.enable_tenant_rls('assure.visit_member');
SELECT app.deny_command('assure.visit_member', 'UPDATE');
CREATE TRIGGER stamp_now BEFORE INSERT ON assure.visit_member
  FOR EACH ROW EXECUTE FUNCTION assure.stamp_now('created_at');

ALTER TABLE assure.monitoring_visit
  ADD COLUMN checklist_version_id uuid,
  ADD COLUMN checklist_answers jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT monitoring_visit_checklist_answers_check CHECK (
      jsonb_typeof(checklist_answers) = 'object'
      AND octet_length(checklist_answers::text) <= 100000
      AND jsonb_array_length(jsonb_path_query_array(checklist_answers, '$.keyvalue()')) <= 100
      AND NOT jsonb_path_exists(checklist_answers, '$.* ? (@.type() != "object"
        || !exists(@.kind ? (@ == "yes_no" || @ == "date" || @ == "short_text")))')),
  ADD CONSTRAINT monitoring_visit_answers_checklist
    CHECK (checklist_version_id IS NOT NULL OR checklist_answers = '{}'),
  ADD CONSTRAINT monitoring_visit_checklist_version_fkey
    FOREIGN KEY (tenant_id, checklist_version_id)
    REFERENCES assure.checklist_version (tenant_id, id) ON DELETE RESTRICT;

ALTER TABLE assure.visit_evidence ADD COLUMN item_id uuid;

-- An erased organisation's visit answers follow its findings: when
-- assure.erase_subject replaces those, each short text answer goes with
-- them, and after that no answer changes. Fires after keep_erased.
CREATE FUNCTION assure.keep_erased_visit_answers()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.checklist_answers = OLD.checklist_answers
     AND (NEW.findings <> 'erased' OR OLD.checklist_answers = '{}') THEN
    RETURN NEW;
  END IF;
  IF NOT party.is_erased(OLD.tenant_id, OLD.organisation_id) THEN
    RETURN NEW;
  END IF;
  IF NEW.checklist_answers <> OLD.checklist_answers THEN
    RAISE EXCEPTION 'An erased party''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.checklist_answers := (
    SELECT pg_catalog.jsonb_object_agg(e.key, CASE
             WHEN e.value ->> 'kind' = 'short_text'
               THEN pg_catalog.jsonb_build_object('kind', 'short_text', 'value', 'erased')
             ELSE e.value END)
      FROM pg_catalog.jsonb_each(OLD.checklist_answers) AS e);
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_erased_answers BEFORE UPDATE ON assure.monitoring_visit
  FOR EACH ROW EXECUTE FUNCTION assure.keep_erased_visit_answers();

GRANT SELECT, DELETE, INSERT (tenant_id, visit_id, membership_id) ON assure.visit_member TO app_api;
GRANT INSERT (checklist_version_id, checklist_answers),
      UPDATE (checklist_version_id, checklist_answers)
   ON assure.monitoring_visit TO app_api;
GRANT INSERT (item_id), UPDATE (item_id) ON assure.visit_evidence TO app_api;
GRANT SELECT ON assure.visit_member TO app_worker;
