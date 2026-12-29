-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0530, down: a decision has no reasons or feedback, as before.
-- Refused while a decision has either, or an organisation has a list of
-- reasons of its own, which would otherwise be lost.

-- The check sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.decision_feedback ADD CONSTRAINT rollback_empty
    CHECK (cardinality(reasons) = 0 AND feedback = '');
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0530 cannot be rolled back while a decision has reasons or feedback: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $refuse$
BEGIN
  ALTER TABLE grants.decision_reason_setting ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0530 cannot be rolled back while an organisation has its own reasons for decisions: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE grants.decision_feedback;
DROP FUNCTION grants.check_decision_feedback();
DROP TABLE grants.decision_reason_setting;
