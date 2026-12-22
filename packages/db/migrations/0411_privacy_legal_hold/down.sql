-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0411, down: no legal holds. An open hold is the one thing that
-- stops a person's records being erased, so the rollback stops while any is.

ALTER TABLE privacy.legal_hold NO FORCE ROW LEVEL SECURITY;
DO $check$
BEGIN
  IF EXISTS (SELECT FROM privacy.legal_hold WHERE lifted_at IS NULL) THEN
    RAISE EXCEPTION 'A legal hold is open. Lift every hold before this rollback.';
  END IF;
END
$check$;

GRANT CREATE ON SCHEMA privacy TO owner_privacy_erase_subject;
SET LOCAL ROLE owner_privacy_erase_subject;
CREATE OR REPLACE FUNCTION privacy.erase_subject(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  requests integer;
  tasks integer;
  messages integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject.party_id AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s privacy data is erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  UPDATE privacy.rights_request r SET summary = NULL
   WHERE r.tenant_id = erase_tenant AND r.subject_person_id = erase_subject.party_id
     AND r.summary IS NOT NULL;
  GET DIAGNOSTICS requests = ROW_COUNT;

  UPDATE privacy.request_task t SET title = 'erased'
    FROM privacy.rights_request r
   WHERE t.tenant_id = erase_tenant AND r.tenant_id = t.tenant_id AND r.id = t.request_id
     AND r.subject_person_id = erase_subject.party_id AND t.title <> 'erased';
  GET DIAGNOSTICS tasks = ROW_COUNT;

  UPDATE privacy.request_message m SET body = NULL
    FROM privacy.rights_request r
   WHERE m.tenant_id = erase_tenant AND r.tenant_id = m.tenant_id AND r.id = m.request_id
     AND r.subject_person_id = erase_subject.party_id AND m.body IS NOT NULL;
  GET DIAGNOSTICS messages = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object(
    'privacy.rights_request', requests, 'privacy.request_task', tasks,
    'privacy.request_message', messages);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA privacy FROM owner_privacy_erase_subject;

DROP TABLE privacy.legal_hold;
DROP FUNCTION privacy.stamp_lifting();

CREATE OR REPLACE FUNCTION privacy.refuse_erased_text()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  written CONSTANT text := pg_catalog.to_jsonb(NEW) ->> TG_ARGV[0];
  person uuid;
BEGIN
  IF written IS NULL OR written = 'erased' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'rights_request' THEN
    person := NEW.subject_person_id;
  ELSE
    SELECT r.subject_person_id INTO person
      FROM privacy.rights_request r
     WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.request_id;
  END IF;
  IF party.is_erased(NEW.tenant_id, person) THEN
    RAISE EXCEPTION 'An erased person''s data never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
