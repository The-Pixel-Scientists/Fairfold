-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0387, up: an award decision under the organisation's delegated
-- authority (#334, after #329's migration 0385). Until now an award was
-- recorded and released by anyone who could do both, whatever its size.
--
-- The API asks Governance's `award` rules about the amount, in the base
-- currency, when an award is recorded and again when it is released:
--
-- - A rule held by a role or team that needs one person, held by whoever
--   recorded the award: nothing more is needed.
-- - Any other rule held by a role or team: the award asks for approval
--   through the approval engine, and the request keeps the authority, so
--   only its holders decide it (migration 0385). The decision names the
--   request, in approval_request_id, and a release needs it approved.
-- - Rules held only by boards: the award names the board's own decision in
--   Governance, in board_decision_id, before it is released.
-- - Rules for awards, and none in force that covers the amount: the award
--   cannot be released.
--
-- The rules live in Governance, so the API checks which case applies. The
-- database holds the two links to what they say: a change to an award's
-- outcome or amount drops its approval and its board's decision, so the
-- changed award is approved again, and a decision whose request is not
-- approved is never released. A decision imported as already released
-- (migration 0292) names neither.

ALTER TABLE grants.decision
  ADD COLUMN approval_request_id uuid,
  ADD COLUMN definition_key text NOT NULL DEFAULT 'grants.award_decision'
    CONSTRAINT decision_approval_key CHECK (definition_key = 'grants.award_decision'),
  ADD COLUMN step_id text NOT NULL DEFAULT 'approve_award'
    CONSTRAINT decision_approval_step CHECK (step_id = 'approve_award'),
  ADD COLUMN board_decision_id uuid,
  ADD CONSTRAINT decision_approval_once UNIQUE (tenant_id, approval_request_id),
  ADD CONSTRAINT decision_approval_award CHECK (
    outcome = 'accepted' OR (approval_request_id IS NULL AND board_decision_id IS NULL)),
  ADD CONSTRAINT decision_approval_request
    FOREIGN KEY (tenant_id, approval_request_id, definition_key, step_id)
    REFERENCES app.approval_request (tenant_id, id, definition_key, step_id) ON DELETE RESTRICT,
  -- A board's decision that an unreleased award names may be removed in
  -- Governance; the award then needs another before it is released.
  ADD CONSTRAINT decision_board_decision
    FOREIGN KEY (tenant_id, board_decision_id)
    REFERENCES governance.decision_record (tenant_id, id) ON DELETE SET NULL (board_decision_id);
CREATE INDEX decision_board_decision ON grants.decision (tenant_id, board_decision_id)
  WHERE board_decision_id IS NOT NULL;

-- A request a decision starts naming is pending and undecided, as every
-- approval link's is (migration 0096).
CREATE TRIGGER check_decision_approval_link BEFORE UPDATE OF approval_request_id
  ON grants.decision
  FOR EACH ROW
  WHEN (NEW.approval_request_id IS NOT NULL
        AND NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id)
  EXECUTE FUNCTION app.check_approval_link();

-- A changed award keeps neither link, and a release needs the request it
-- names, where it names one, approved. Its read runs under the caller's
-- row-level security, and the share lock keeps the request as it was read
-- until the release commits.
CREATE FUNCTION grants.check_decision_authority()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.outcome, NEW.amount_minor, NEW.currency)
       IS DISTINCT FROM (OLD.outcome, OLD.amount_minor, OLD.currency)
     AND ((NEW.approval_request_id IS NOT NULL
           AND NEW.approval_request_id IS NOT DISTINCT FROM OLD.approval_request_id)
          OR (NEW.board_decision_id IS NOT NULL
              AND NEW.board_decision_id IS NOT DISTINCT FROM OLD.board_decision_id)) THEN
    RAISE EXCEPTION 'A changed award is approved again.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_approval_changed';
  END IF;
  IF NEW.released_by IS NOT NULL AND OLD.released_by IS NULL
     AND NEW.approval_request_id IS NOT NULL THEN
    PERFORM FROM app.approval_request r
      WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.approval_request_id
        AND r.status = 'approved'
      FOR SHARE OF r;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'An award waiting for approval is not released.'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_approval_needed';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_decision_authority BEFORE UPDATE ON grants.decision
  FOR EACH ROW EXECUTE FUNCTION grants.check_decision_authority();

GRANT UPDATE (approval_request_id, board_decision_id) ON grants.decision TO app_api;
