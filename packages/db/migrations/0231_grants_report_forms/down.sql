-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0231, down: no report forms, drafts, report conditions or
-- notices that a report is open. Report forms, answers and which report a
-- condition waits on are lost; a sent report's text stays in its message.
-- No outbox row or template is lost: notices and their templates stay, and
-- while any exists the kind and outcome checks hold for new rows only (NOT
-- VALID), as 0198's down does. Nothing cascades.

REVOKE SELECT (report_due_soon_days) ON grants.round FROM app_worker;

ALTER TABLE grants.reminder_email
  DROP CONSTRAINT reminder_email_subject,
  ADD CONSTRAINT reminder_email_subject CHECK (
    (kind = 'draft_closing') = (application_id IS NOT NULL)
    AND (kind = 'review_overdue') = (assignment_id IS NOT NULL)
    AND (progress_report_id IS NULL OR kind IN ('report_overdue', 'report_escalated'))) NOT VALID,
  DROP CONSTRAINT reminder_email_kind_check,
  ADD CONSTRAINT reminder_email_kind_check CHECK (kind IN (
    'draft_closing', 'review_overdue', 'report_overdue', 'report_escalated')) NOT VALID;

REVOKE INSERT (open_enabled, open_template_version_id),
       UPDATE (open_enabled, open_template_version_id)
    ON grants.reminder_setting FROM app_api;
ALTER TABLE grants.reminder_setting
  DROP CONSTRAINT reminder_setting_open_template,
  DROP CONSTRAINT reminder_setting_open_on,
  DROP COLUMN open_template_kind,
  DROP COLUMN open_template_version_id,
  DROP COLUMN open_enabled;

ALTER TABLE grants.email_template_version
  DROP CONSTRAINT email_template_version_outcome_check,
  ADD CONSTRAINT email_template_version_outcome_check CHECK (outcome IN (
    'accepted', 'waitlisted', 'declined', 'draft_closing', 'review_overdue',
    'report_overdue', 'report_escalated')) NOT VALID;

DO $validate$
BEGIN
  ALTER TABLE grants.reminder_email VALIDATE CONSTRAINT reminder_email_kind_check;
  ALTER TABLE grants.reminder_email VALIDATE CONSTRAINT reminder_email_subject;
  ALTER TABLE grants.email_template_version VALIDATE CONSTRAINT email_template_version_outcome_check;
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'Report notices remain, so the kind and outcome checks hold for new rows only.';
END
$validate$;

REVOKE INSERT (report_id), UPDATE (report_id) ON grants.award_condition FROM app_api;
DROP INDEX grants.award_condition_report;
ALTER TABLE grants.award_condition
  DROP CONSTRAINT award_condition_report,
  DROP COLUMN report_id;

REVOKE SELECT (definition, answers, answers_saved_at, submitted_at, submitted_message_id,
               reviewed_at, created_at),
       UPDATE (answers)
    ON grants.progress_report FROM app_worker;
DROP TRIGGER refuse_erased_report_answers ON grants.progress_report;
DROP FUNCTION grants.refuse_erased_report_answers();
REVOKE INSERT (definition), UPDATE (answers, answers_saved_at)
    ON grants.progress_report FROM app_api;
ALTER TABLE grants.progress_report
  DROP CONSTRAINT progress_report_of_application,
  DROP COLUMN answers_saved_at,
  DROP COLUMN answers,
  DROP COLUMN definition;

REVOKE UPDATE (report_form) ON grants.round FROM app_api;
ALTER TABLE grants.round DROP COLUMN report_form;
