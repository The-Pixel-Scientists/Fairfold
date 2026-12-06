-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0163, down: remove the governance schema, in reverse order.
-- Dropping it would lose every governance row (switching governance off, by
-- contrast, keeps them), so this refuses, before it changes anything, while
-- any governance table holds a row. Row-level security hides every tenant's
-- rows from migrator, but validating a check reads every row whatever the
-- policies. Outside development the rollback for this migration is a
-- restore from backup (ADR 0003). Nothing cascades: while a later
-- migration's objects still refer to these tables, this fails and changes
-- nothing.

DO $refuse$
DECLARE
  governance_table regclass;
BEGIN
  FOR governance_table IN SELECT c.oid FROM pg_catalog.pg_class c
                           WHERE c.relnamespace = 'governance'::regnamespace
                             AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              governance_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0163 cannot be rolled back while governance holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE governance.delegation_rule;
DROP TABLE governance.decision_record;
DROP TABLE governance.agenda_item;
DROP FUNCTION governance.refuse_approved();
DROP TABLE governance.meeting;
DROP FUNCTION governance.keep_approved();
DROP TABLE governance.board;
DROP FUNCTION governance.keep_archived();
DROP SCHEMA governance;
