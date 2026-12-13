-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0219, up: conflicts of interest checked when votes are recorded
-- (ADR 0053's governance module, issue #122).
--
-- A declared interest may name the organisation it is in, and a decision
-- may name the organisations it is about. When named votes are recorded,
-- the server looks for an interest that held on the day of the decision in
-- one of those organisations. What happens then is each group's own rule:
-- 'warn' lets the vote stand once the person recording it confirms it, and
-- 'stop' lets the member only be recorded as taking no part. Either way the
-- vote keeps the interest it was checked against, so the record shows it.
--
-- governance.decision_subject holds the organisations a decision is about.
-- Like a vote, nothing is added to or removed from it once the meeting's
-- minutes are approved; a change of organisation_id, which only a merge
-- makes, passes.

ALTER TABLE governance.board
  ADD COLUMN conflict_rule text NOT NULL DEFAULT 'warn'
    CONSTRAINT board_conflict_rule CHECK (conflict_rule IN ('warn', 'stop'));
GRANT INSERT (conflict_rule), UPDATE (conflict_rule) ON governance.board TO app_api;

ALTER TABLE governance.declared_interest
  ADD COLUMN organisation_id uuid,
  ADD CONSTRAINT declared_interest_organisation
    FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT;
CREATE INDEX declared_interest_organisation
  ON governance.declared_interest (tenant_id, organisation_id)
  WHERE organisation_id IS NOT NULL;
GRANT INSERT (organisation_id), UPDATE (organisation_id)
   ON governance.declared_interest TO app_api;

-- One organisation a decision is about. The server replaces a decision's
-- organisations together, and they go with the decision if it is removed.
CREATE TABLE governance.decision_subject (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, decision_id, organisation_id),
  FOREIGN KEY (tenant_id, decision_id) REFERENCES governance.decision_record (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX decision_subject_organisation
  ON governance.decision_subject (tenant_id, organisation_id);
SELECT app.enable_tenant_rls('governance.decision_subject');
CREATE TRIGGER set_created_at BEFORE INSERT ON governance.decision_subject
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON governance.decision_subject
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');
CREATE TRIGGER refuse_approved BEFORE INSERT OR DELETE ON governance.decision_subject
  FOR EACH ROW EXECUTE FUNCTION governance.refuse_approved_vote();
GRANT SELECT, DELETE, INSERT (tenant_id, decision_id, organisation_id), UPDATE (organisation_id)
   ON governance.decision_subject TO app_api;
GRANT SELECT ON governance.decision_subject TO app_worker;

-- The interest a vote was checked against, where one held. An interest a
-- vote names can be ended but not removed.
ALTER TABLE governance.vote
  ADD COLUMN conflict_interest_id uuid,
  ADD CONSTRAINT vote_conflict_interest
    FOREIGN KEY (tenant_id, conflict_interest_id)
    REFERENCES governance.declared_interest (tenant_id, id) ON DELETE RESTRICT;
CREATE INDEX vote_conflict_interest
  ON governance.vote (tenant_id, conflict_interest_id)
  WHERE conflict_interest_id IS NOT NULL;
GRANT INSERT (conflict_interest_id) ON governance.vote TO app_api;
