-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0413, down: remove the field schema, in reverse order.
-- Dropping it would lose every field row (switching the Field App off, by
-- contrast, keeps them), so this refuses, before it changes anything, while
-- any field table holds a row. Row-level security hides every tenant's
-- rows from migrator, but validating a check reads every row whatever the
-- policies. Outside development the rollback for this migration is a
-- restore from backup (ADR 0003). Nothing cascades: while a later
-- migration's objects still refer to these tables, this fails and changes
-- nothing.

DO $refuse$
DECLARE
  field_table regclass;
BEGIN
  FOR field_table IN SELECT c.oid FROM pg_catalog.pg_class c
                           WHERE c.relnamespace = 'field'::regnamespace
                             AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              field_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0413 cannot be rolled back while field holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE field.submission;
DROP FUNCTION field.check_submission();
DROP TABLE field.packet;
DROP FUNCTION field.keep_erased_work();
DROP TABLE field.device;
DROP FUNCTION field.check_device();
DROP TABLE field.setting;
DROP SCHEMA field;
