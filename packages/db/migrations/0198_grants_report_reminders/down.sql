-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0198, down: no report reminders. Settings lose their report
-- columns. No outbox row or template is lost: report reminders and their
-- templates stay, and while any exists the kind and outcome checks hold for
-- new rows only (NOT VALID), as 0068's down does. Validating a check reads
-- every row whatever the policies. Nothing cascades.

REVOKE SELECT (report_escalate_after_days) ON grants.round FROM app_worker;
REVOKE SELECT (tenant_id, id, application_id, title, due_on, state, created_by)
    ON grants.progress_report FROM app_worker;
REVOKE INSERT (progress_report_id) ON grants.reminder_email FROM app_worker;

-- As 0116 left it.
CREATE OR REPLACE FUNCTION grants.keep_reminder_email()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.recipient_person_id IS NOT NULL AND NEW.recipient_person_id IS NULL
     AND current_user <> 'owner_grants_erase_reminders' THEN
    RAISE EXCEPTION 'Only erasure clears a reminder''s recipient.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.recipient_person_id IS DISTINCT FROM OLD.recipient_person_id
     AND OLD.recipient_person_id IS NOT NULL AND NEW.recipient_person_id IS NOT NULL THEN
    IF pg_catalog.to_jsonb(NEW) - 'recipient_person_id'
       IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'recipient_person_id' THEN
      RAISE EXCEPTION 'A reminder''s recipient moves only on its own.'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.kind, NEW.application_id, NEW.assignment_id,
      NEW.template_version_id, NEW.occurrence, NEW.created_at) IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.kind, OLD.application_id, OLD.assignment_id,
      OLD.template_version_id, OLD.occurrence, OLD.created_at)
     OR (NEW.recipient_person_id IS DISTINCT FROM OLD.recipient_person_id
         AND NEW.recipient_person_id IS NOT NULL) THEN
    RAISE EXCEPTION 'What a reminder is about, and who it is for, never change.'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.attempts := OLD.attempts;
  NEW.last_attempt_at := OLD.last_attempt_at;
  NEW.sent_at := OLD.sent_at;
  RETURN NEW;
END
$function$;

DROP INDEX grants.reminder_email_report_once;
ALTER TABLE grants.reminder_email
  DROP CONSTRAINT reminder_email_report,
  DROP CONSTRAINT reminder_email_subject,
  DROP COLUMN progress_report_id,
  ADD CONSTRAINT reminder_email_subject CHECK (
    (kind = 'draft_closing') = (application_id IS NOT NULL)
    AND (kind = 'review_overdue') = (assignment_id IS NOT NULL)) NOT VALID,
  DROP CONSTRAINT reminder_email_kind_check,
  ADD CONSTRAINT reminder_email_kind_check
    CHECK (kind IN ('draft_closing', 'review_overdue')) NOT VALID;

REVOKE INSERT (report_enabled, report_repeat_every_days, report_template_version_id,
               escalation_enabled, escalation_template_version_id),
       UPDATE (report_enabled, report_repeat_every_days, report_template_version_id,
               escalation_enabled, escalation_template_version_id)
    ON grants.reminder_setting FROM app_api;
ALTER TABLE grants.reminder_setting
  DROP CONSTRAINT reminder_setting_escalation_template,
  DROP CONSTRAINT reminder_setting_report_template,
  DROP CONSTRAINT reminder_setting_escalation_on,
  DROP CONSTRAINT reminder_setting_report_on,
  DROP COLUMN escalation_template_kind,
  DROP COLUMN escalation_template_version_id,
  DROP COLUMN escalation_enabled,
  DROP COLUMN report_template_kind,
  DROP COLUMN report_template_version_id,
  DROP COLUMN report_repeat_every_days,
  DROP COLUMN report_enabled;

ALTER TABLE grants.email_template_version
  DROP CONSTRAINT email_template_version_outcome_check,
  ADD CONSTRAINT email_template_version_outcome_check CHECK (outcome IN (
    'accepted', 'waitlisted', 'declined', 'draft_closing', 'review_overdue')) NOT VALID;

DO $validate$
BEGIN
  ALTER TABLE grants.reminder_email VALIDATE CONSTRAINT reminder_email_kind_check;
  ALTER TABLE grants.reminder_email VALIDATE CONSTRAINT reminder_email_subject;
  ALTER TABLE grants.email_template_version VALIDATE CONSTRAINT email_template_version_outcome_check;
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Report reminders remain, so the kind and outcome checks hold for new rows only.';
END
$validate$;
