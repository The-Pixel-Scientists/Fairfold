-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0231, up: progress reports a grantee writes on a page of their
-- own, to a form the funder sets, and that can hold a payment back.
--
-- - grants.round.report_form: the form a round's progress reports ask, a
--   form definition as the form engine checks it, written only by the API.
--   None means the funder's default, one box for the report's text.
-- - grants.progress_report.definition: the form a report asks, copied from
--   its round when staff schedule it, so changing the round's form later
--   never changes a report already owed. None (reports scheduled before
--   this migration) is the default form.
-- - grants.progress_report.answers: what the grantee has written so far,
--   saved as a draft as they go and sent when they are ready. Each answer is
--   classified with the most any answer can be (special category), as an
--   application's are, and is the grantee's own for subject access.
-- - grants.award_condition.report_id: a condition met when that report of
--   the same award is accepted, so a payment it holds waits for the report.
--   A report a condition waits on cannot be removed until the condition is.
-- - A reminder kind, report_open: the grantee is told when a report opens,
--   its round's due-soon days before its due date, with its own template
--   kind and its own switch in the round's reminder setting, as the overdue
--   and escalation reminders have (migration 0198).
-- - Erased is final (ADR 0027): an erased grantee's report answers never
--   change, except that the erasure job (app_worker) takes them away, and
--   no report is added for them. The subject access export reads a report
--   as the grants module's subject data lists it.

ALTER TABLE grants.round
  ADD COLUMN report_form jsonb
    CONSTRAINT round_report_form CHECK (report_form IS NULL OR jsonb_typeof(report_form) = 'object');
GRANT UPDATE (report_form) ON grants.round TO app_api;

ALTER TABLE grants.progress_report
  ADD COLUMN definition jsonb
    CONSTRAINT progress_report_definition
      CHECK (definition IS NULL OR jsonb_typeof(definition) = 'object'),
  ADD COLUMN answers jsonb NOT NULL DEFAULT '{}'
    CONSTRAINT progress_report_answers CHECK (jsonb_typeof(answers) = 'object'),
  ADD COLUMN answers_saved_at timestamptz,
  ADD CONSTRAINT progress_report_of_application UNIQUE (tenant_id, application_id, id);
GRANT INSERT (definition), UPDATE (answers, answers_saved_at)
   ON grants.progress_report TO app_api;

CREATE FUNCTION grants.refuse_erased_report_answers()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  applicant uuid;
  removes_only boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.answers = OLD.answers
     AND NEW.application_id = OLD.application_id THEN
    RETURN NEW;
  END IF;
  removes_only := TG_OP = 'UPDATE' AND NEW.application_id = OLD.application_id
    AND OLD.answers OPERATOR(pg_catalog.@>) NEW.answers;
  SELECT a.applicant_person_id INTO applicant
    FROM grants.application a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id;
  IF party.is_erased(NEW.tenant_id, applicant) THEN
    IF removes_only AND current_user = 'app_worker' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'An erased grantee''s report answers never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF current_user = 'app_worker' THEN
    RAISE EXCEPTION 'The erasure job takes answers away only from an erased grantee''s report.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_report_answers
  BEFORE INSERT OR UPDATE OF application_id, answers ON grants.progress_report
  FOR EACH ROW EXECUTE FUNCTION grants.refuse_erased_report_answers();
GRANT SELECT (definition, answers, answers_saved_at, submitted_at, submitted_message_id,
              reviewed_at, created_at),
      UPDATE (answers)
   ON grants.progress_report TO app_worker;

ALTER TABLE grants.award_condition
  ADD COLUMN report_id uuid,
  ADD CONSTRAINT award_condition_report
    FOREIGN KEY (tenant_id, application_id, report_id)
    REFERENCES grants.progress_report (tenant_id, application_id, id) ON DELETE RESTRICT;
CREATE INDEX award_condition_report ON grants.award_condition (tenant_id, report_id)
  WHERE report_id IS NOT NULL;
GRANT INSERT (report_id), UPDATE (report_id) ON grants.award_condition TO app_api;

ALTER TABLE grants.email_template_version
  DROP CONSTRAINT email_template_version_outcome_check,
  ADD CONSTRAINT email_template_version_outcome_check CHECK (outcome IN (
    'accepted', 'waitlisted', 'declined', 'draft_closing', 'review_overdue',
    'report_overdue', 'report_escalated', 'report_open'));

ALTER TABLE grants.reminder_setting
  ADD COLUMN open_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN open_template_version_id uuid,
  ADD COLUMN open_template_kind text NOT NULL GENERATED ALWAYS AS ('report_open') STORED,
  ADD CONSTRAINT reminder_setting_open_on CHECK (
    NOT open_enabled OR open_template_version_id IS NOT NULL),
  ADD CONSTRAINT reminder_setting_open_template
    FOREIGN KEY (tenant_id, open_template_version_id, open_template_kind)
    REFERENCES grants.email_template_version (tenant_id, id, outcome) ON DELETE RESTRICT;
GRANT INSERT (open_enabled, open_template_version_id),
      UPDATE (open_enabled, open_template_version_id)
   ON grants.reminder_setting TO app_api;

ALTER TABLE grants.reminder_email
  DROP CONSTRAINT reminder_email_kind_check,
  ADD CONSTRAINT reminder_email_kind_check CHECK (kind IN (
    'draft_closing', 'review_overdue', 'report_overdue', 'report_escalated', 'report_open')),
  DROP CONSTRAINT reminder_email_subject,
  ADD CONSTRAINT reminder_email_subject CHECK (
    (kind = 'draft_closing') = (application_id IS NOT NULL)
    AND (kind = 'review_overdue') = (assignment_id IS NOT NULL)
    AND (progress_report_id IS NULL
         OR kind IN ('report_overdue', 'report_escalated', 'report_open')));

-- The scan reads when each round's reports open.
GRANT SELECT (report_due_soon_days) ON grants.round TO app_worker;
