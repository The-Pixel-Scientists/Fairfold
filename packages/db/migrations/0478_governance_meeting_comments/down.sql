-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0478, down: drops the comments on meetings. It refuses, changing
-- nothing, while there is one. Row-level security hides rows from migrator,
-- but validating a check reads every row.

DO $refuse$
BEGIN
  ALTER TABLE governance.meeting_comment ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0478 cannot be rolled back while there are comments on meetings: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE governance.meeting_comment;
DROP FUNCTION governance.refuse_closed_meeting_comment();
