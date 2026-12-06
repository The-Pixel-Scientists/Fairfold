-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0144, down: remove payment requests and payment runs, in reverse
-- order. Dropping them would lose every request and run, so this refuses,
-- before it changes anything, while any of the four tables holds a row.
-- Row-level security hides every tenant's rows from migrator, but validating
-- a check reads every row whatever the policies. Outside development the
-- rollback for this migration is a restore from backup (ADR 0003).

DO $refuse$
DECLARE
  finance_table regclass;
BEGIN
  FOREACH finance_table IN ARRAY ARRAY['finance.payment_run_approval', 'finance.payment_run_item',
                                       'finance.payment_run', 'finance.payment_request']::regclass[]
  LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              finance_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0144 cannot be rolled back while payment requests or runs exist: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TRIGGER refuse_paid_details_deletion ON finance.bank_account_version;
DROP FUNCTION finance.refuse_paid_details_deletion();
DROP TABLE finance.payment_run_approval;
DROP FUNCTION finance.check_payment_run_approval();
DROP TABLE finance.payment_run_item;
DROP FUNCTION finance.check_payment_run_item_delete();
DROP FUNCTION finance.check_payment_run_item_insert();
DROP TABLE finance.payment_run;
DROP FUNCTION finance.check_payment_run_update();
DROP FUNCTION finance.payment_run_release_problem(uuid);
DROP FUNCTION finance.check_payment_run_insert();
DROP TABLE finance.payment_request;
DROP FUNCTION finance.check_payment_request_update();
DROP FUNCTION finance.check_payment_request_insert();
DROP FUNCTION finance.payee_payable(uuid);
