-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0500, down: remove the figures copied from the accounts and the
-- fund that income goes to. Dropping them would lose both, so this refuses,
-- before it changes anything, while either is held. Row-level security
-- hides every tenant's rows from migrator, but validating a check reads
-- every row whatever the policies. Outside development the rollback for
-- this migration is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE funds.accounts_figure ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE funds.settings ADD CONSTRAINT rollback_empty CHECK (income_fund_id IS NULL);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0500 cannot be rolled back while funds holds figures from the accounts or a fund for income: they would be lost.';
END
$refuse$;

ALTER TABLE funds.settings DROP CONSTRAINT rollback_empty;
DROP INDEX funds.settings_income_fund;
ALTER TABLE funds.settings DROP COLUMN income_fund_id;
DROP TABLE funds.accounts_figure;
DROP FUNCTION funds.check_accounts_figure();
