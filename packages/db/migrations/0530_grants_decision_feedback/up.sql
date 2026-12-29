-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0530, up: why an application was not funded, and what the
-- applicant is told about it (ADR 0115).
--
-- A decision said accepted, waitlisted or declined, and never why. Now:
--
-- - grants.decision_reason_setting: the organisation's own list of reasons,
--   one row for each tenant that has changed what ships.
-- - grants.decision_feedback: a decision's reasons, by their keys in that
--   list, and the feedback written for the applicant. One row for a decision
--   that has either. Reasons are staff's alone. The feedback is shown to the
--   applicant once the decision is released, and never before.
--
-- Both are kept apart from grants.decision, which never changes once it is
-- released. So this never changes after release either, except that erasing
-- the applicant takes the feedback away. An award has no reasons against it,
-- and may have feedback.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.decision_reason_setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- An array of {key, label, about, used}, in the order they are offered.
  reasons jsonb NOT NULL
    CONSTRAINT decision_reason_setting_reasons CHECK (
      jsonb_typeof(reasons) = 'array' AND jsonb_array_length(reasons) BETWEEN 1 AND 40
      AND octet_length(reasons::text) <= 32768),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT decision_reason_setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX decision_reason_setting_updated_by
  ON grants.decision_reason_setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.decision_reason_setting');
SELECT app.deny_command('grants.decision_reason_setting', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.decision_reason_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, reasons, updated_by), UPDATE (reasons, updated_by)
   ON grants.decision_reason_setting TO app_api;

CREATE TABLE grants.decision_feedback (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL,
  reasons text[] NOT NULL DEFAULT '{}'
    CONSTRAINT decision_feedback_reasons CHECK (
      cardinality(reasons) <= 10 AND array_position(reasons, NULL) IS NULL
      AND array_to_string(reasons, ',') ~ '^([a-z0-9_-]{1,40}(,[a-z0-9_-]{1,40})*)?$'),
  feedback text NOT NULL DEFAULT ''
    CONSTRAINT decision_feedback_length CHECK (char_length(feedback) <= 3000)
    CONSTRAINT decision_feedback_text CHECK (feedback !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT decision_feedback_once UNIQUE (tenant_id, decision_id),
  FOREIGN KEY (tenant_id, decision_id)
    REFERENCES grants.decision (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX decision_feedback_created_by ON grants.decision_feedback (tenant_id, created_by);
CREATE INDEX decision_feedback_updated_by ON grants.decision_feedback (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.decision_feedback');
SELECT app.deny_command('grants.decision_feedback', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.decision_feedback
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.decision_feedback
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Written only while its decision is unreleased, for a decision with no
-- award where it gives reasons, and never about an erased applicant. The
-- share lock makes a release in flight wait for this, or this see it. The
-- erasure job may take the feedback away, once the applicant is erased.
CREATE FUNCTION grants.check_decision_feedback()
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
CREATE TRIGGER check_decision_feedback BEFORE INSERT OR UPDATE ON grants.decision_feedback
  FOR EACH ROW EXECUTE FUNCTION grants.check_decision_feedback();

GRANT SELECT, INSERT (tenant_id, decision_id, reasons, feedback, created_by, updated_by),
      UPDATE (reasons, feedback, updated_by)
   ON grants.decision_feedback TO app_api;
GRANT SELECT, UPDATE (feedback) ON grants.decision_feedback TO app_worker;
