-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0164, down: remove the tables that name the people in
-- governance, and app_worker's use of the schema.
--
-- Row-level security hides every tenant's rows from migrator, so this cannot
-- look for rows first, but adding a check reads every row whatever the
-- policies. It refuses while any of the three tables holds a row, and the
-- rollback then changes nothing: seats, declared interests and votes would
-- be lost with the tables. Restore the backup taken before the rollback
-- instead (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE governance.board_member ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE governance.declared_interest ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE governance.vote ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0164 cannot be rolled back while governance holds seats, declared interests or votes: they would be lost with the tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE governance.vote;
DROP FUNCTION governance.refuse_approved_vote();
DROP TABLE governance.declared_interest;
DROP TABLE governance.board_member;
DROP FUNCTION governance.keep_erased();
REVOKE USAGE ON SCHEMA governance FROM app_worker;
