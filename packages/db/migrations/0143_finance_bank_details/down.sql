-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0143, down: remove payee bank details and the finance schema, in
-- reverse order. Dropping them would lose every version and verification, so
-- this refuses, before it changes anything, while any finance table holds a
-- row. Row-level security hides every tenant's rows from migrator, but
-- validating a check reads every row whatever the policies. Outside
-- development the rollback for this migration is a restore from backup (ADR
-- 0003). Nothing cascades: while a later migration's objects still refer to
-- these tables, this fails and changes nothing.

DO $refuse$
DECLARE
  finance_table regclass;
BEGIN
  FOR finance_table IN SELECT c.oid FROM pg_catalog.pg_class c
                        WHERE c.relnamespace = 'finance'::regnamespace AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              finance_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0143 cannot be rolled back while finance holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE finance.bank_account_verification;
DROP TABLE finance.bank_account_version_approval;
DROP FUNCTION finance.check_bank_account_verification();
DROP FUNCTION finance.check_bank_account_version_approval();
DROP FUNCTION finance.active_bank_account_version(uuid);
DROP TABLE finance.bank_account_version;
DROP FUNCTION finance.check_bank_account_version_update();
DROP FUNCTION finance.check_bank_account_version_insert();
DROP FUNCTION finance.add_working_days(timestamptz, integer);
DROP FUNCTION finance.acting_member(boolean);
DROP SCHEMA finance;
