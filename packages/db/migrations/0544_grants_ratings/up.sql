-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0544, up: red, amber and green ratings (ADR 0126).
--
-- A grant's rating is worked out from its records each time it is read, so
-- it is not stored. What staff decide is:
--
-- - grants.rating_setting: when a grant's checks and a programme's measures
--   turn amber and red. One row for each tenant that has changed what ships.
-- - grants.rating_by_hand: a rating staff set on a grant in place of the
--   worked-out one, with why, up to a last day. Setting another, or going
--   back to the worked-out one, ends it, once and for good. No row is changed
--   otherwise, and none is removed, so the history is whole. The one
--   exception is the reason, which may be about the applicant: the erasure
--   job takes it away once they are erased.
-- - grants.progress_report.first_submitted_at: when a report first came in.
--   Sending one back and getting it again moves submitted_at, and a report
--   that came in on time did so whatever was asked about it afterwards.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

CREATE TABLE grants.rating_setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- {check: {on, amber, red}} for each check on a grant.
  checks jsonb NOT NULL
    CONSTRAINT rating_setting_checks CHECK (
      jsonb_typeof(checks) = 'object' AND octet_length(checks::text) <= 4096),
  -- {measure: {on, amber, red}} for each measure on a programme's scorecard.
  measures jsonb NOT NULL
    CONSTRAINT rating_setting_measures CHECK (
      jsonb_typeof(measures) = 'object' AND octet_length(measures::text) <= 4096),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT rating_setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX rating_setting_updated_by ON grants.rating_setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.rating_setting');
SELECT app.deny_command('grants.rating_setting', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.rating_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, checks, measures, updated_by),
      UPDATE (checks, measures, updated_by)
   ON grants.rating_setting TO app_api;

CREATE TABLE grants.rating_by_hand (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  rating text NOT NULL CHECK (rating IN ('red', 'amber', 'green')),
  -- Why. Not `reason`: a personal column's name is hidden from every log line, and why a
  -- request was refused is logged under that one.
  explanation text NOT NULL
    CONSTRAINT rating_by_hand_explanation_length CHECK (char_length(explanation) <= 500)
    CONSTRAINT rating_by_hand_explanation_text CHECK (explanation !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  -- The last day it counts.
  until_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  -- When staff ended it before that, by setting another or going back to the worked-out one.
  ended_at timestamptz,
  ended_by uuid,
  UNIQUE (tenant_id, id),
  CONSTRAINT rating_by_hand_ended CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, ended_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
-- One at a time on a grant: setting another ends the one before in the same transaction.
CREATE UNIQUE INDEX rating_by_hand_one ON grants.rating_by_hand (tenant_id, application_id)
  WHERE ended_at IS NULL;
CREATE INDEX rating_by_hand_application ON grants.rating_by_hand (tenant_id, application_id);
CREATE INDEX rating_by_hand_created_by ON grants.rating_by_hand (tenant_id, created_by);
CREATE INDEX rating_by_hand_ended_by ON grants.rating_by_hand (tenant_id, ended_by);
SELECT app.enable_tenant_rls('grants.rating_by_hand');
SELECT app.deny_command('grants.rating_by_hand', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.rating_by_hand
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT,
      INSERT (tenant_id, application_id, rating, explanation, until_on, created_by),
      UPDATE (ended_at, ended_by)
   ON grants.rating_by_hand TO app_api;

-- A rating is given with a reason, and none is given once the applicant is
-- erased (ADR 0027). One that was ended stays ended, at the
-- time it was. The erasure job may take the reason away, and only once the
-- applicant is erased.
CREATE FUNCTION grants.keep_rating_by_hand()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  applicant uuid;
BEGIN
  SELECT a.applicant_person_id INTO applicant
    FROM grants.application a
   WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id;
  IF TG_OP = 'INSERT' THEN
    IF NEW.explanation = '' THEN
      RAISE EXCEPTION 'A rating set by hand says why.' USING ERRCODE = 'check_violation';
    END IF;
    IF party.is_erased(NEW.tenant_id, applicant) THEN
      RAISE EXCEPTION 'Nothing more is written about an erased applicant.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  IF current_user = 'app_worker' THEN
    IF NEW.explanation = OLD.explanation
       OR (NEW.explanation = '' AND party.is_erased(OLD.tenant_id, applicant)) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'The erasure job only takes the reason off an erased applicant''s rating.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'A rating that was ended never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.ended_at IS NOT NULL THEN
    NEW.ended_at := now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_rating_by_hand BEFORE INSERT OR UPDATE ON grants.rating_by_hand
  FOR EACH ROW EXECUTE FUNCTION grants.keep_rating_by_hand();
-- The subject access export reads a rating with its reason, which the erasure job takes away.
GRANT SELECT, UPDATE (explanation) ON grants.rating_by_hand TO app_worker;

ALTER TABLE grants.progress_report ADD COLUMN first_submitted_at timestamptz;
GRANT UPDATE (first_submitted_at) ON grants.progress_report TO app_api;
GRANT SELECT (first_submitted_at) ON grants.progress_report TO app_worker;
