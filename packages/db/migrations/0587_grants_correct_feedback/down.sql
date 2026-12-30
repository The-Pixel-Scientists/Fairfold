-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0587, down: released feedback never changes, as before. Refused
-- while any has been corrected, for what it said before would be lost.

-- The check sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.feedback_correction ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0587 cannot be rolled back while feedback has been corrected: what it said before would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

CREATE OR REPLACE FUNCTION grants.check_decision_feedback()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  applicant uuid;
  outcome text;
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'Feedback is written only in its own tenant.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_user = 'app_worker' THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.feedback = OLD.feedback THEN
        RETURN NEW;
      END IF;
    END IF;
    SELECT a.applicant_person_id INTO applicant
      FROM grants.decision d
      JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
     WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id;
    IF TG_OP = 'UPDATE' AND NEW.feedback = '' AND party.is_erased(NEW.tenant_id, applicant) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'The erasure job only takes an erased applicant''s feedback away.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.decision_id IS DISTINCT FROM OLD.decision_id THEN
    RAISE EXCEPTION 'Feedback stays with its decision.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  SELECT a.applicant_person_id, d.outcome INTO applicant, outcome
    FROM grants.decision d
    JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
   WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id AND d.released_at IS NULL
     FOR SHARE OF d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A released decision''s feedback never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF outcome = 'accepted' AND cardinality(NEW.reasons) > 0 THEN
    RAISE EXCEPTION 'An award has no reasons against it.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_feedback_outcome';
  END IF;
  IF NEW.feedback <> '' AND party.is_erased(NEW.tenant_id, applicant) THEN
    RAISE EXCEPTION 'Nothing more is written about an erased applicant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

DROP TABLE grants.feedback_correction;
DROP FUNCTION grants.check_feedback_correction();
