-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0387, down: awards no longer name an approval or a board's
-- decision. The approval requests they named stay in the approval engine.

DROP TRIGGER check_decision_authority ON grants.decision;
DROP FUNCTION grants.check_decision_authority();
DROP TRIGGER check_decision_approval_link ON grants.decision;
DROP INDEX grants.decision_board_decision;
ALTER TABLE grants.decision
  DROP CONSTRAINT decision_board_decision,
  DROP CONSTRAINT decision_approval_request,
  DROP CONSTRAINT decision_approval_award,
  DROP CONSTRAINT decision_approval_once,
  DROP COLUMN board_decision_id,
  DROP COLUMN step_id,
  DROP COLUMN definition_key,
  DROP COLUMN approval_request_id;
