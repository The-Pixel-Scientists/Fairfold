-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0492, down: an ask to change a grant is the portal form's alone,
-- as migration 0381 left it. Refused while there are asks it had no room
-- for, which would otherwise be lost.

-- The checks see every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.variation_request
    ADD CONSTRAINT rollback_plain CHECK (NOT logged AND kind <> 'report');
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0492 cannot be rolled back while a grant holds an ask logged from a message, or one for a later report date: it would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE grants.change_setting;

CREATE OR REPLACE FUNCTION grants.check_variation_request()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
      RAISE EXCEPTION 'A variation request is made only in its own tenant.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    NEW.requested_at := pg_catalog.now();
    PERFORM FROM grants.application a
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id AND a.status = 'submitted'
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Only a submitted application''s grant takes a variation request.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' THEN
    RAISE EXCEPTION 'An answered variation request never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.application_id, NEW.kind, NEW.proposed_end_on, NEW.proposed_award_minor,
      NEW.message_id, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM
     (OLD.application_id, OLD.kind, OLD.proposed_end_on, OLD.proposed_award_minor,
      OLD.message_id, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'A variation request''s ask never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state <> 'waiting' THEN
    NEW.decided_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

DROP INDEX grants.variation_request_message;
DROP INDEX grants.variation_request_waiting;
ALTER TABLE grants.variation_request
  DROP CONSTRAINT rollback_plain,
  DROP CONSTRAINT variation_request_made,
  DROP CONSTRAINT variation_request_logged,
  DROP CONSTRAINT variation_request_proposal,
  DROP CONSTRAINT variation_request_kind_check,
  DROP COLUMN logged,
  DROP COLUMN progress_report_id,
  DROP COLUMN proposed_due_on,
  DROP COLUMN moves,
  DROP COLUMN summary,
  DROP COLUMN report_date_change_id,
  DROP COLUMN made,
  ADD CONSTRAINT variation_request_kind_check
    CHECK (kind IN ('time', 'budget', 'amount', 'other')),
  ADD CONSTRAINT variation_request_proposal CHECK (
    (kind = 'time') = (proposed_end_on IS NOT NULL)
    AND (proposed_award_minor IS NULL OR kind = 'amount'));
CREATE UNIQUE INDEX variation_request_waiting ON grants.variation_request
  (tenant_id, application_id, kind) WHERE state = 'waiting';
