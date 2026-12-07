-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0192, down: removes agent access. It refuses while an agent
-- table holds a row or an audit event names a connection, since the rows
-- would be lost.

DO $refuse$
DECLARE
  agent_table regclass;
BEGIN
  IF EXISTS (SELECT FROM app.audit_event WHERE connection_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Migration 0192 cannot be rolled back while an audit event names a connection.'
      USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
  END IF;
  FOR agent_table IN SELECT c.oid FROM pg_catalog.pg_class c
                      WHERE c.relnamespace = 'connect'::regnamespace AND c.relkind = 'r'
                        AND c.relname LIKE 'agent\_%' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              agent_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0192 cannot be rolled back while agent access holds rows: they would be lost with the tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP INDEX auth.audit_event_access_lost;

REVOKE INSERT (connection_id) ON app.audit_event FROM app_api;
DROP INDEX app.audit_event_connection;
ALTER TABLE app.audit_event DROP CONSTRAINT audit_event_connection;
ALTER TABLE app.audit_event DROP COLUMN connection_id;

DROP TABLE connect.agent_call;
DROP TABLE connect.agent_token;
DROP FUNCTION connect.set_agent_token_times();
DROP TABLE connect.agent_code;
DROP FUNCTION connect.keep_used();
DROP FUNCTION connect.set_code_times();
DROP FUNCTION connect.refuse_dead_connection();
DROP TABLE connect.agent_connection;
DROP FUNCTION connect.keep_connection();
DROP FUNCTION connect.set_connection_times();
DROP TABLE connect.agent_client;
DROP FUNCTION connect.keep_agent_client();
DROP TABLE connect.agent_tool;
DROP TABLE connect.agent_settings;
