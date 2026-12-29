-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0502, down: forget what a record was put right to. Without it a
-- second change to the same income would never be shown, so this refuses,
-- before it changes anything, while any is kept. Row-level security hides
-- every tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback is a restore from
-- backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE finance.accounts_record
    ADD CONSTRAINT rollback_empty CHECK (put_right_to IS NULL);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0502 cannot be rolled back while a record of income was put right: what it was put right to would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

ALTER TABLE finance.accounts_record
  DROP CONSTRAINT rollback_empty,
  DROP CONSTRAINT accounts_record_put_right_to,
  DROP COLUMN put_right_to;
