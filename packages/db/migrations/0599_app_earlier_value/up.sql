-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0599, up: what personal or free text said before it was changed
-- (ADR 0141). The audit log keeps no personal value (ADR 0027), so for these
-- fields it said that something had changed and never what was lost.
--
-- A row holds one field's earlier words and belongs to the audit event that
-- says who changed it and when. It shows only on the record's own history,
-- to those who may read the record, and never in the audit log. It goes
-- with its event, with the record, and with the person when they are erased.
--
-- No app role changes a row. A module that deletes or clears a record gives
-- that table the trigger app.forget_earlier_values(), which takes the
-- record's rows with it. The function runs with the rights of whoever
-- cleared the record, so an approved function that does needs DELETE here.

CREATE TABLE app.earlier_value (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_event_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  subject_party_id uuid,
  field_id text NOT NULL CHECK (field_id ~ '^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$'),
  value text NOT NULL CHECK (octet_length(value) <= 262144),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, audit_event_id, field_id),
  FOREIGN KEY (tenant_id, audit_event_id) REFERENCES app.audit_event (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, subject_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT
);
CREATE INDEX earlier_value_entity ON app.earlier_value (tenant_id, entity_id);
CREATE INDEX earlier_value_subject ON app.earlier_value (tenant_id, subject_party_id)
  WHERE subject_party_id IS NOT NULL;
SELECT app.enable_tenant_rls('app.earlier_value');
SELECT app.deny_command('app.earlier_value', 'UPDATE');

GRANT SELECT, INSERT, DELETE ON app.earlier_value TO app_api, app_worker;
GRANT DELETE, SELECT (tenant_id, entity_id) ON app.earlier_value TO owner_app_apply_retention;

CREATE FUNCTION app.forget_earlier_values()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  DELETE FROM app.earlier_value
   WHERE tenant_id = OLD.tenant_id AND entity_id = OLD.id;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION app.forget_earlier_values() FROM PUBLIC;
