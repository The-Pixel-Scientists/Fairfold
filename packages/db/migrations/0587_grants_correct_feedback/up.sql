-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0587, up: feedback an applicant has been given can be put right
-- (ADR 0115). Until now it never changed once the decision was released, so
-- a wrong name or a slip stayed for good, and an applicant who asked for
-- feedback afterwards could not be given any where they read the outcome.
--
-- grants.feedback_correction is what the feedback said before each change,
-- who changed it, when and why. The database takes the earlier words from
-- the feedback itself, so a correction cannot misreport them, and refuses a
-- change to released feedback that has no correction beside it. The outcome,
-- the amount and the reasons stay as they were released.
--
-- Every row is the tenant's own, under row-level security.

CREATE TABLE grants.feedback_correction (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL,
  -- Empty where none had been written.
  feedback_before text NOT NULL DEFAULT ''
    CONSTRAINT feedback_correction_before_length CHECK (char_length(feedback_before) <= 3000)
    CONSTRAINT feedback_correction_before_text CHECK (feedback_before !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- For staff. Empty only once the applicant is erased.
  why text NOT NULL
    CONSTRAINT feedback_correction_why_length CHECK (char_length(why) <= 500)
    CONSTRAINT feedback_correction_why_text CHECK (why !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  corrected_at timestamptz NOT NULL DEFAULT now(),
  corrected_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, decision_id)
    REFERENCES grants.decision (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, corrected_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX feedback_correction_decision
  ON grants.feedback_correction (tenant_id, decision_id, corrected_at DESC);
CREATE INDEX feedback_correction_corrected_by ON grants.feedback_correction (tenant_id, corrected_by);
SELECT app.enable_tenant_rls('grants.feedback_correction');
SELECT app.deny_command('grants.feedback_correction', 'DELETE');

-- Made only of a released decision, with the words as they stand and the
-- time it is made. Never changed after, except that the erasure job takes
-- the words away once the applicant is erased.
CREATE FUNCTION grants.check_feedback_correction()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  applicant uuid;
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM app.current_tenant_id() THEN
    RAISE EXCEPTION 'A correction is written only in its own tenant.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT a.applicant_person_id INTO applicant
    FROM grants.decision d
    JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
   WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id AND d.released_at IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a released decision''s feedback is corrected.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    IF NEW.feedback_before = '' AND NEW.why = ''
       AND (NEW.id, NEW.decision_id, NEW.corrected_at, NEW.corrected_by)
           IS NOT DISTINCT FROM (OLD.id, OLD.decision_id, OLD.corrected_at, OLD.corrected_by)
       AND party.is_erased(NEW.tenant_id, applicant) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A correction never changes. The erasure job takes its words away for an erased applicant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF party.is_erased(NEW.tenant_id, applicant) THEN
    RAISE EXCEPTION 'Nothing more is written about an erased applicant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.why = '' THEN
    RAISE EXCEPTION 'A correction says why.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'feedback_correction_why';
  END IF;
  NEW.corrected_at := now();
  NEW.feedback_before := COALESCE(
    (SELECT f.feedback FROM grants.decision_feedback f
      WHERE f.tenant_id = NEW.tenant_id AND f.decision_id = NEW.decision_id), '');
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_feedback_correction BEFORE INSERT OR UPDATE ON grants.feedback_correction
  FOR EACH ROW EXECUTE FUNCTION grants.check_feedback_correction();

GRANT SELECT, INSERT (tenant_id, decision_id, why, corrected_by)
   ON grants.feedback_correction TO app_api;
GRANT SELECT, UPDATE (feedback_before, why) ON grants.feedback_correction TO app_worker;

-- As migration 0530 made it, with the way in for a correction.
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
    -- Released: only the feedback, and only with the correction that keeps
    -- what it said before, made in this same transaction.
    SELECT a.applicant_person_id INTO applicant
      FROM grants.decision d
      JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
      JOIN grants.feedback_correction c ON c.tenant_id = d.tenant_id AND c.decision_id = d.id
     WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.decision_id
       AND c.corrected_at = now()
       AND c.feedback_before = CASE TG_OP WHEN 'UPDATE' THEN OLD.feedback ELSE '' END
     LIMIT 1;
    IF NOT FOUND
       OR NEW.reasons IS DISTINCT FROM (CASE TG_OP WHEN 'UPDATE' THEN OLD.reasons ELSE '{}' END) THEN
      RAISE EXCEPTION 'A released decision''s feedback changes only by a correction.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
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
