-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0490, down: no dates on a grant, nothing kept of what was first
-- agreed, and no moves of a report's due date; a report keeps the date it has
-- now. The checks refuse while a variation of a grant's dates is stored, or
-- while two variations of one award wait.

CREATE OR REPLACE FUNCTION grants.check_variation_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status <> 'requested' THEN
    RAISE EXCEPTION 'A settled variation does not change.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_settled_fixed';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.application_id, NEW.reason, NEW.award_before_minor,
      NEW.award_after_minor, NEW.payments, NEW.approval_request_id, NEW.created_at,
      NEW.created_by, NEW.kind)
       IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.application_id, OLD.reason, OLD.award_before_minor,
      OLD.award_after_minor, OLD.payments, OLD.approval_request_id, OLD.created_at,
      OLD.created_by, OLD.kind) THEN
    RAISE EXCEPTION 'A variation keeps what it asked for.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_fixed';
  END IF;
  -- Settling is the change of status; the database sets when.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.settled_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

DROP INDEX grants.variation_one_waiting;
CREATE UNIQUE INDEX variation_one_waiting ON grants.variation (tenant_id, application_id)
  WHERE status = 'requested';

REVOKE UPDATE (award_before_minor, award_after_minor) ON grants.variation FROM app_api;
ALTER TABLE grants.variation
  DROP CONSTRAINT variation_dates,
  DROP CONSTRAINT variation_kind_amount,
  ADD CONSTRAINT variation_kind_amount CHECK (
    (kind <> 'move' OR award_after_minor = award_before_minor)
    AND (kind <> 'writeback' OR award_after_minor < award_before_minor)),
  DROP CONSTRAINT variation_kind,
  ADD CONSTRAINT variation_kind CHECK (kind IN ('change', 'move', 'writeback')),
  DROP COLUMN starts_before,
  DROP COLUMN starts_after,
  DROP COLUMN ends_before,
  DROP COLUMN ends_after;

-- Two reminders for one report's two due dates cannot both stay under the
-- narrower rule, so the ones about a date it moved to go.
DELETE FROM grants.reminder_email WHERE moved_to IS NOT NULL;
DROP INDEX grants.reminder_email_report_once;
CREATE UNIQUE INDEX reminder_email_report_once
  ON grants.reminder_email (tenant_id, progress_report_id, kind, occurrence)
  WHERE progress_report_id IS NOT NULL;
ALTER TABLE grants.reminder_email DROP COLUMN moved_to;

REVOKE UPDATE (due_on, covers_from, covers_to) ON grants.progress_report FROM app_api;
DROP TRIGGER check_report_moved ON grants.progress_report;
DROP FUNCTION grants.check_report_moved();

DROP TABLE grants.report_date_change;
DROP TABLE grants.original_terms;
DROP FUNCTION grants.keep_original_terms();
DROP TABLE grants.grant_dates;
