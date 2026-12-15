-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0295, down: remove logged emails, the inbox, logging addresses,
-- their queues and app_mail_log's rights, and put crm.erase_subject() back
-- as migration 0063 made it. The roles script keeps the roles themselves.
-- It refuses while either queue holds a job that has not finished.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('crm.mail_log_fan_out', 'crm.mail_log_fan_out.dead',
                            'crm.mail_log', 'crm.mail_log.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The mail log queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('crm.mail_log_fan_out', 'crm.mail_log_fan_out.dead',
                'crm.mail_log', 'crm.mail_log.dead');
SELECT pgboss.delete_queue('crm.mail_log');
SELECT pgboss.delete_queue('crm.mail_log.dead');
SELECT pgboss.delete_queue('crm.mail_log_fan_out');
SELECT pgboss.delete_queue('crm.mail_log_fan_out.dead');

GRANT CREATE ON SCHEMA crm TO owner_crm_erase_subject;
SET LOCAL ROLE owner_crm_erase_subject;
CREATE OR REPLACE FUNCTION crm.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  interactions integer;
  import_rows integer;
  references_cleared integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s crm data is erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  UPDATE crm.interaction i SET summary = 'erased'
   WHERE i.tenant_id = erase_tenant AND i.party_id = erase_subject.party_id
     AND i.summary <> 'erased';
  GET DIAGNOSTICS interactions = ROW_COUNT;

  UPDATE crm.import_row r SET cells = '{}'
   WHERE r.tenant_id = erase_tenant AND r.cells <> '{}'
     AND (r.created_party_id = erase_subject.party_id
          OR r.duplicate_party_id = erase_subject.party_id);
  GET DIAGNOSTICS import_rows = ROW_COUNT;

  UPDATE crm.external_reference e SET external_id = 'erased:' || e.id::text, url = NULL
   WHERE e.tenant_id = erase_tenant AND e.party_id = erase_subject.party_id
     AND (e.external_id <> 'erased:' || e.id::text OR e.url IS NOT NULL);
  GET DIAGNOSTICS references_cleared = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object('crm.interaction', interactions,
                                       'crm.import_row', import_rows,
                                       'crm.external_reference', references_cleared);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA crm FROM owner_crm_erase_subject;

DROP FUNCTION crm.receive_logged_email(text, bytea, uuid);
DROP POLICY receive_logged_email_select ON app.tenant;
DROP POLICY receive_logged_email_select ON app.tenant_module;
REVOKE ALL ON app.tenant, app.tenant_module FROM owner_crm_receive_logged_email;
REVOKE ALL ON SCHEMA app, crm FROM owner_crm_receive_logged_email;
REVOKE ALL ON FUNCTION app.current_tenant_id() FROM owner_crm_receive_logged_email;

SET LOCAL ROLE owner_party_is_erased;
REVOKE EXECUTE ON FUNCTION party.is_erased(uuid, uuid) FROM app_mail_log;
RESET ROLE;
REVOKE ALL ON app.membership, app.file, app.audit_event, app.retention_policy FROM app_mail_log;
REVOKE ALL ON party.party, party.person, party.relationship FROM app_mail_log;
REVOKE ALL ON grants.application, grants.decision FROM app_mail_log;
REVOKE ALL ON crm.interaction FROM app_mail_log;
REVOKE SELECT (logged_email_id) ON crm.interaction FROM app_worker;
REVOKE ALL ON FUNCTION app.current_tenant_id() FROM app_mail_log;
REVOKE ALL ON SCHEMA app, party, crm, grants FROM app_mail_log;

DROP INDEX crm.interaction_logged_email_party;
ALTER TABLE crm.interaction DROP CONSTRAINT interaction_logged_email,
  DROP COLUMN logged_email_id;

DROP TABLE crm.logged_email_file;
DROP TABLE crm.logged_email_record;
DROP TABLE crm.logged_email_party;
DROP TABLE crm.mail_inbox;
DROP TABLE crm.logged_email;
DROP TABLE crm.mail_log_address;
