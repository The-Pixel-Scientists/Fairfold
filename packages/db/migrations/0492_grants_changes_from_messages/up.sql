-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0492, up: changes to a grant made from a message (ADR 0097).
--
-- A grantee could ask to change their grant on a form in the portal
-- (migration 0381). What they asked for in an email or a message was only
-- words. Now a member can write down each thing a message asks for, and an
-- ask of either sort is linked to the change it led to:
--
-- - grants.variation_request gains `logged`, for an ask a member wrote down
--   from a message, with that message as its message_id. A grantee's own
--   form still allows one waiting ask of each kind; a message may hold
--   several, so logged ones are outside that rule.
-- - A kind, 'report': a new due date for one progress report.
-- - `moves`, money between budget lines: an array of {from, to,
--   amountMinor}, where a line is {category, year, quarter}. A budget is
--   saved whole and its lines get new ids, so a line is named by what makes
--   it one of a kind.
-- - `summary`, what a logged ask is for in a member's words, where its kind
--   has no fields of its own. Staff's account, as a variation's reason is.
-- - The change it led to: variation_id as before, report_date_change_id for
--   a report that moved, and `made` where agreeing to it moved the money.
-- - grants.change_setting: what the organisation calls each kind of change
--   and which it uses. One row for each tenant that has changed what ships.
--
-- Every row is the tenant's own, under row-level security; tenant_id comes
-- from app.current_tenant_id() on insert.

ALTER TABLE grants.variation_request
  ADD COLUMN logged boolean NOT NULL DEFAULT false,
  ADD COLUMN progress_report_id uuid,
  ADD COLUMN proposed_due_on date
    CHECK (proposed_due_on BETWEEN DATE '1900-01-01' AND DATE '2200-12-31'),
  ADD COLUMN moves jsonb
    CONSTRAINT variation_request_moves CHECK (
      jsonb_typeof(moves) = 'array' AND jsonb_array_length(moves) BETWEEN 1 AND 20),
  ADD COLUMN summary text
    CONSTRAINT variation_request_summary_length CHECK (char_length(summary) BETWEEN 1 AND 1000)
    CONSTRAINT variation_request_summary_text CHECK (summary !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]|^[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[\n \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'),
  ADD COLUMN report_date_change_id uuid,
  ADD COLUMN made boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT variation_request_kind_check,
  ADD CONSTRAINT variation_request_kind_check
    CHECK (kind IN ('report', 'time', 'budget', 'amount', 'other')),
  DROP CONSTRAINT variation_request_proposal,
  ADD CONSTRAINT variation_request_proposal CHECK (
    (kind = 'time') = (proposed_end_on IS NOT NULL)
    AND (kind = 'report') = (proposed_due_on IS NOT NULL)
    AND (progress_report_id IS NULL OR kind = 'report')
    AND (proposed_award_minor IS NULL OR kind = 'amount')
    AND (moves IS NULL OR (kind = 'budget' AND logged))
    AND (summary IS NULL OR logged)),
  -- A logged ask always says what was asked for.
  ADD CONSTRAINT variation_request_logged CHECK (
    NOT logged OR kind IN ('time', 'report')
    OR (kind = 'amount' AND proposed_award_minor IS NOT NULL)
    OR (kind = 'budget' AND (moves IS NOT NULL OR summary IS NOT NULL))
    OR (kind = 'other' AND summary IS NOT NULL)),
  ADD CONSTRAINT variation_request_made CHECK (
    (report_date_change_id IS NULL OR (state = 'accepted' AND kind = 'report'))
    AND (NOT made OR (state = 'accepted' AND kind = 'budget'))),
  -- A report that is removed takes its moves with it, and leaves the ask.
  ADD FOREIGN KEY (tenant_id, progress_report_id)
    REFERENCES grants.progress_report (tenant_id, id) ON DELETE SET NULL (progress_report_id),
  ADD FOREIGN KEY (tenant_id, report_date_change_id)
    REFERENCES grants.report_date_change (tenant_id, id)
    ON DELETE SET NULL (report_date_change_id);

DROP INDEX grants.variation_request_waiting;
CREATE UNIQUE INDEX variation_request_waiting ON grants.variation_request
  (tenant_id, application_id, kind) WHERE state = 'waiting' AND NOT logged;
CREATE INDEX variation_request_message ON grants.variation_request (tenant_id, message_id);
CREATE INDEX variation_request_progress_report
  ON grants.variation_request (tenant_id, progress_report_id)
  WHERE progress_report_id IS NOT NULL;
CREATE INDEX variation_request_report_date_change
  ON grants.variation_request (tenant_id, report_date_change_id)
  WHERE report_date_change_id IS NOT NULL;

-- As migration 0381, and: the message is in one of the application's own
-- conversations, a logged ask comes from what the grantee wrote, and a
-- report belongs to the same application. A report removed later clears its
-- links, whatever the ask's state.
CREATE OR REPLACE FUNCTION grants.check_variation_request()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  links CONSTANT text[] := ARRAY['progress_report_id', 'report_date_change_id'];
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
    PERFORM FROM app.message m
      JOIN grants.application_message l ON l.tenant_id = m.tenant_id AND l.thread_id = m.thread_id
     WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.message_id
       AND l.application_id = NEW.application_id AND m.side = 'applicant';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A variation request comes from a message the grantee wrote about this grant.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_request_from_message';
    END IF;
    IF NEW.kind = 'report' THEN
      PERFORM FROM grants.progress_report r
       WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.progress_report_id
         AND r.application_id = NEW.application_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'The report is not one of this grant''s.'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'variation_request_own_report';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - links = pg_catalog.to_jsonb(OLD) - links
     AND (NEW.progress_report_id IS NULL
          OR NEW.progress_report_id IS NOT DISTINCT FROM OLD.progress_report_id)
     AND (NEW.report_date_change_id IS NULL
          OR NEW.report_date_change_id IS NOT DISTINCT FROM OLD.report_date_change_id) THEN
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' THEN
    RAISE EXCEPTION 'An answered variation request never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.application_id, NEW.kind, NEW.proposed_end_on, NEW.proposed_award_minor,
      NEW.message_id, NEW.requested_by, NEW.requested_at, NEW.logged, NEW.progress_report_id,
      NEW.proposed_due_on, NEW.moves, NEW.summary)
     IS DISTINCT FROM
     (OLD.application_id, OLD.kind, OLD.proposed_end_on, OLD.proposed_award_minor,
      OLD.message_id, OLD.requested_by, OLD.requested_at, OLD.logged, OLD.progress_report_id,
      OLD.proposed_due_on, OLD.moves, OLD.summary) THEN
    RAISE EXCEPTION 'A variation request''s ask never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.state <> 'waiting' THEN
    NEW.decided_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

GRANT INSERT (logged, progress_report_id, proposed_due_on, moves, summary),
      UPDATE (report_date_change_id, made)
   ON grants.variation_request TO app_api;

CREATE TABLE grants.change_setting (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- An array of {kind, label, about, used}, one for each kind.
  kinds jsonb NOT NULL
    CONSTRAINT change_setting_kinds CHECK (
      jsonb_typeof(kinds) = 'array' AND jsonb_array_length(kinds) BETWEEN 1 AND 20
      AND octet_length(kinds::text) <= 16384),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  UNIQUE (tenant_id, id),
  CONSTRAINT change_setting_once UNIQUE (tenant_id),
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX change_setting_updated_by ON grants.change_setting (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.change_setting');
SELECT app.deny_command('grants.change_setting', 'DELETE');
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON grants.change_setting
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, kinds, updated_by), UPDATE (kinds, updated_by)
   ON grants.change_setting TO app_api;
