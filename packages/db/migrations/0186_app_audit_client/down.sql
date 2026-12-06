-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0186, down: remove the API client of audit events in reverse
-- order. Dropping the column loses it for the events written for clients
-- since 0186, which then read as plain system events; every other audit
-- value stays. To keep them, restore the backup taken before the rollback
-- (ADR 0003). Stop the API first.

REVOKE INSERT (client_id) ON app.audit_event FROM app_api;
DROP INDEX app.audit_event_client;
ALTER TABLE app.audit_event DROP CONSTRAINT audit_event_client;
ALTER TABLE app.audit_event DROP COLUMN client_id;
