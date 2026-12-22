-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0405, down: remove the volunteers schema, in reverse order. It
-- refuses, before it changes anything, while any of its tables holds a row,
-- as migration 0163's does and for its reasons.

DO $refuse$
DECLARE
  volunteers_table regclass;
BEGIN
  FOR volunteers_table IN SELECT c.oid FROM pg_catalog.pg_class c
                           WHERE c.relnamespace = 'volunteers'::regnamespace
                             AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              volunteers_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0405 cannot be rolled back while volunteers holds rows: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE volunteers.thanks;
DROP TABLE volunteers.evidence;
DROP TABLE volunteers.stage_move;
DROP TABLE volunteers.involvement;
DROP TABLE volunteers.volunteer;
DROP TABLE volunteers.role_requirement;
DROP TABLE volunteers.role;
DROP TABLE volunteers.list_item;
DROP TABLE volunteers.requirement;
DROP TABLE volunteers.stage;
DROP TABLE volunteers.setting;
DROP FUNCTION volunteers.keep_move();
DROP FUNCTION volunteers.keep_erased();
REVOKE ALL ON SCHEMA volunteers FROM app_api, app_worker;
DROP SCHEMA volunteers;
