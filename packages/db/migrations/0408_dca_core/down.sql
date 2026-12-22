-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0408, down: remove the dca schema, in reverse order. Dropping
-- it would lose every project, purchase and contract (switching the tool
-- off, by contrast, keeps them), so this refuses, before it changes anything,
-- while any dca table holds a row. Row-level security hides every
-- tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback for this
-- migration is a restore from backup (ADR 0003). Nothing cascades: while a
-- later migration's objects still refer to these tables, this fails and
-- changes nothing.

DO $refuse$
DECLARE
  dca_table regclass;
BEGIN
  FOR dca_table IN SELECT c.oid FROM pg_catalog.pg_class c
                      WHERE c.relnamespace = 'dca'::regnamespace AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              dca_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0408 cannot be rolled back while dca holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE dca.project_task;
DROP TABLE dca.shared_cost;
DROP TABLE dca.support;
DROP TABLE dca.document;
DROP TABLE dca.contract_payment;
DROP TABLE dca.contract;
DROP TABLE dca.purchase_approval;
DROP TABLE dca.quote;
DROP TABLE dca.purchase;
DROP TABLE dca.cost;
DROP TABLE dca.budget_line;
DROP TABLE dca.partner;
DROP TABLE dca.team_member;
DROP TABLE dca.milestone;
DROP TABLE dca.project;
DROP TABLE dca.settings;
DROP FUNCTION dca.link_file();
DROP FUNCTION dca.check_project();
DROP FUNCTION dca.check_contract();
DROP FUNCTION dca.check_contract_payment();
DROP FUNCTION dca.check_purchase_settled();
DROP FUNCTION dca.check_purchase_approval_change();
DROP FUNCTION dca.check_cost_change();
DROP FUNCTION dca.check_project_open();
DROP SCHEMA dca;
