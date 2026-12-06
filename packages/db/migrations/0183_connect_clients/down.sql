-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0183, down: remove the connect schema, in reverse order.
-- Dropping it would lose every client (switching connect off, by contrast,
-- keeps them), so this refuses, before it changes anything, while any
-- connect table holds a row. Row-level security hides every tenant's rows
-- from migrator, but validating a check reads every row whatever the
-- policies. Outside development the rollback for this migration is a
-- restore from backup (ADR 0003). Nothing cascades: while a later
-- migration's objects still refer to these tables, this fails and changes
-- nothing.

DO $refuse$
DECLARE
  connect_table regclass;
BEGIN
  FOR connect_table IN SELECT c.oid FROM pg_catalog.pg_class c
                        WHERE c.relnamespace = 'connect'::regnamespace AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              connect_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0183 cannot be rolled back while connect holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TABLE connect.api_token;
DROP FUNCTION connect.set_token_times();
DROP TABLE connect.api_client_secret;
DROP FUNCTION connect.keep_secret_revoked();
DROP FUNCTION connect.set_secret_times();
DROP FUNCTION connect.refuse_revoked_client();
DROP TABLE connect.api_client;
DROP FUNCTION connect.keep_api_client();
DROP SCHEMA connect;
