-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0198, up: progress report reminders. A round's reminder setting
-- may also remind a grantee whose progress report is overdue, on the day it
-- becomes overdue and every few days after, and tell staff when a report
-- reaches its round's escalate step (0133's report_escalate_after_days).
-- Each has its own reminder template kind, as drafts and reviews do (0068).
-- Values copy modules/grants/src/contracts/reminders. Reminders only remind
-- (rule 9): nothing here changes a report.
--
-- An outbox row about a report names it. Removing a report that was never
-- sent, as staff may, keeps its reminders and clears the name, as erasure
-- clears a recipient.

ALTER TABLE grants.email_template_version
  DROP CONSTRAINT email_template_version_outcome_check,
  ADD CONSTRAINT email_template_version_outcome_check CHECK (outcome IN (
    'accepted', 'waitlisted', 'declined', 'draft_closing', 'review_overdue',
    'report_overdue', 'report_escalated'));

ALTER TABLE grants.reminder_setting
  ADD COLUMN report_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN report_repeat_every_days integer NOT NULL DEFAULT 7
    CONSTRAINT reminder_setting_report_repeat CHECK (report_repeat_every_days BETWEEN 1 AND 30),
  ADD COLUMN report_template_version_id uuid,
  ADD COLUMN report_template_kind text NOT NULL GENERATED ALWAYS AS ('report_overdue') STORED,
  ADD COLUMN escalation_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN escalation_template_version_id uuid,
  ADD COLUMN escalation_template_kind text NOT NULL GENERATED ALWAYS AS ('report_escalated') STORED,
  ADD CONSTRAINT reminder_setting_report_on CHECK (
    NOT report_enabled OR report_template_version_id IS NOT NULL),
  ADD CONSTRAINT reminder_setting_escalation_on CHECK (
    NOT escalation_enabled OR escalation_template_version_id IS NOT NULL),
  ADD CONSTRAINT reminder_setting_report_template
    FOREIGN KEY (tenant_id, report_template_version_id, report_template_kind)
    REFERENCES grants.email_template_version (tenant_id, id, outcome) ON DELETE RESTRICT,
  ADD CONSTRAINT reminder_setting_escalation_template
    FOREIGN KEY (tenant_id, escalation_template_version_id, escalation_template_kind)
    REFERENCES grants.email_template_version (tenant_id, id, outcome) ON DELETE RESTRICT;

GRANT INSERT (report_enabled, report_repeat_every_days, report_template_version_id,
              escalation_enabled, escalation_template_version_id),
      UPDATE (report_enabled, report_repeat_every_days, report_template_version_id,
              escalation_enabled, escalation_template_version_id)
   ON grants.reminder_setting TO app_api;

ALTER TABLE grants.reminder_email
  ADD COLUMN progress_report_id uuid,
  DROP CONSTRAINT reminder_email_kind_check,
  ADD CONSTRAINT reminder_email_kind_check CHECK (kind IN (
    'draft_closing', 'review_overdue', 'report_overdue', 'report_escalated')),
  DROP CONSTRAINT reminder_email_subject,
  ADD CONSTRAINT reminder_email_subject CHECK (
    (kind = 'draft_closing') = (application_id IS NOT NULL)
    AND (kind = 'review_overdue') = (assignment_id IS NOT NULL)
    AND (progress_report_id IS NULL OR kind IN ('report_overdue', 'report_escalated'))),
  ADD CONSTRAINT reminder_email_report
    FOREIGN KEY (tenant_id, progress_report_id)
    REFERENCES grants.progress_report (tenant_id, id) ON DELETE SET NULL (progress_report_id);
CREATE UNIQUE INDEX reminder_email_report_once
  ON grants.reminder_email (tenant_id, progress_report_id, kind, occurrence)
  WHERE progress_report_id IS NOT NULL;

-- As 0116's, and a report's name may only be cleared, which the report's
-- foreign key does when staff remove it.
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
         AND NEW.recipient_person_id IS NOT NULL)
     OR (NEW.progress_report_id IS DISTINCT FROM OLD.progress_report_id
         AND NEW.progress_report_id IS NOT NULL) THEN
    RAISE EXCEPTION 'What a reminder is about, and who it is for, never change.'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.attempts := OLD.attempts;
  NEW.last_attempt_at := OLD.last_attempt_at;
  NEW.sent_at := OLD.sent_at;
  RETURN NEW;
END
$function$;

-- The scan and the send read each report not yet accepted, its round's
-- ladder and who scheduled it, whose own person is told at escalation.
GRANT INSERT (progress_report_id) ON grants.reminder_email TO app_worker;
GRANT SELECT (tenant_id, id, application_id, title, due_on, state, created_by)
   ON grants.progress_report TO app_worker;
GRANT SELECT (report_escalate_after_days) ON grants.round TO app_worker;
