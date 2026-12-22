-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0409, down: remove the funds schema, in reverse order. Dropping
-- it would lose every fund, budget and allocation (switching the tool off,
-- by contrast, keeps them), so this refuses, before it changes anything,
-- while any funds table holds a row. Row-level security hides every
-- tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback for this
-- migration is a restore from backup (ADR 0003). Nothing cascades: while a
-- later migration's objects still refer to these tables, this fails and
-- changes nothing.

DO $refuse$
DECLARE
  funds_table regclass;
BEGIN
  FOR funds_table IN SELECT c.oid FROM pg_catalog.pg_class c
                      WHERE c.relnamespace = 'funds'::regnamespace AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              funds_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0409 cannot be rolled back while funds holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE funds.fund_task;
DROP TABLE funds.budget_move;
DROP FUNCTION funds.check_move_change();
DROP TABLE funds.allocation;
DROP FUNCTION funds.check_allocation();
DROP TABLE funds.budget;
DROP FUNCTION funds.check_budget();
DROP TABLE funds.fund_programme;
DROP TABLE funds.fund;
DROP FUNCTION funds.check_fund();
DROP TABLE funds.period;
DROP FUNCTION funds.check_period();
DROP TABLE funds.settings;
DROP SCHEMA funds;
