-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0186, up: the API client an audit event was written for
-- (ADR 0044, "every action a client takes is audited with the client as the
-- actor"; ADR 0055).
--
-- A client's event keeps actor_kind 'system', as a job's does (migration
-- 0037), so every policy, trigger and reader of the actor stays as it is,
-- and names the client in client_id. The audit log's reader shows such an
-- event's actor as the client. A client is revoked, never deleted, but the
-- column has no foreign key: the audit trail belongs to the platform and
-- does not depend on a tool's own tables. An event names a job or a client,
-- never both.
--
-- No row is rewritten: the column has no default, past events keep null,
-- and the constraint is added NOT VALID and then validated. The restrictive
-- UPDATE and DELETE policies cover the column as they cover every other.
ALTER TABLE app.audit_event ADD COLUMN client_id uuid;

ALTER TABLE app.audit_event ADD CONSTRAINT audit_event_client
  CHECK (client_id IS NULL OR (actor_kind = 'system' AND job_id IS NULL)) NOT VALID;
ALTER TABLE app.audit_event VALIDATE CONSTRAINT audit_event_client;

CREATE INDEX audit_event_client ON app.audit_event (tenant_id, client_id)
  WHERE client_id IS NOT NULL;

-- Only the API answers a client's requests, so only app_api may name one.
GRANT INSERT (client_id) ON app.audit_event TO app_api;
