-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0414, down: remove the people schema, in reverse order. It
-- refuses, before it changes anything, while any of its tables holds a row,
-- as migration 0163's does and for its reasons.

DO $refuse$
DECLARE
  own_table regclass;
BEGIN
  FOREACH own_table IN ARRAY ARRAY[
    'people.setting',
    'people.stage',
    'people.list_item',
    'people.vacancy',
    'people.panel_member',
    'people.criterion',
    'people.wanted_document',
    'people.question']::regclass[] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              own_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0414 cannot be rolled back while people holds rows: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE people.question;
DROP TABLE people.wanted_document;
DROP TABLE people.criterion;
DROP TABLE people.panel_member;
DROP TABLE people.vacancy;
DROP TABLE people.list_item;
DROP TABLE people.stage;
DROP TABLE people.setting;
REVOKE ALL ON SCHEMA people FROM app_api, app_worker;
DROP SCHEMA people;
