-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0460, down: remove the membership schema, in reverse order. It
-- refuses, before it changes anything, while any of its tables holds a row,
-- as migration 0163's does and for its reasons.

DO $refuse$
DECLARE
  own_table regclass;
BEGIN
  FOREACH own_table IN ARRAY ARRAY[
    'membership.setting',
    'membership.grade',
    'membership.list_item',
    'membership.member',
    'membership.contact',
    'membership.application']::regclass[] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              own_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0460 cannot be rolled back while membership holds rows: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE membership.application;
DROP TABLE membership.contact;
DROP TABLE membership.member;
DROP TABLE membership.list_item;
DROP TABLE membership.grade;
DROP TABLE membership.setting;
DROP FUNCTION membership.keep_erased();
REVOKE ALL ON SCHEMA membership FROM app_api, app_worker;
DROP SCHEMA membership;
