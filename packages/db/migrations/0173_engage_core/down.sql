-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0173, down: remove the engage schema, in reverse order.
-- Dropping it would lose every mailing and delivery (switching engage off,
-- by contrast, keeps them), so this refuses, before it changes anything,
-- while any engage table holds a row. Row-level security hides every
-- tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback for this
-- migration is a restore from backup (ADR 0003). Nothing cascades: while a
-- later migration's objects still refer to these tables, this fails and
-- changes nothing.

DO $refuse$
DECLARE
  engage_table regclass;
BEGIN
  FOR engage_table IN SELECT c.oid FROM pg_catalog.pg_class c
                       WHERE c.relnamespace = 'engage'::regnamespace AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              engage_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0173 cannot be rolled back while engage holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE engage.delivery;
DROP FUNCTION engage.check_delivery_mailing();
DROP FUNCTION engage.check_delivery_change();
DROP TABLE engage.mailing;
DROP FUNCTION engage.keep_sent_mailing();
DROP FUNCTION engage.check_mailing_change();
DROP SCHEMA engage;
