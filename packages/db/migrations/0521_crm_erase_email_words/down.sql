-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0521, down: erasure as migration 0455 left it. What was erased
-- stays erased.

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
  emails integer;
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

  UPDATE crm.import_row r SET cells = '{}', compared = NULL
   WHERE r.tenant_id = erase_tenant AND r.cells <> '{}'
     AND (r.created_party_id = erase_subject.party_id
          OR r.duplicate_party_id = erase_subject.party_id
          OR r.matched_party_id = erase_subject.party_id);
  GET DIAGNOSTICS import_rows = ROW_COUNT;

  UPDATE crm.external_reference e SET external_id = 'erased:' || e.id::text, url = NULL
   WHERE e.tenant_id = erase_tenant AND e.party_id = erase_subject.party_id
     AND (e.external_id <> 'erased:' || e.id::text OR e.url IS NOT NULL);
  GET DIAGNOSTICS references_cleared = ROW_COUNT;

  UPDATE crm.logged_email m
     SET subject = 'erased', body = 'erased', from_name = NULL, from_address = 'erased',
         to_addresses = '{}', cc_addresses = '{}', message_id = NULL,
         erased_at = pg_catalog.now()
   WHERE m.tenant_id = erase_tenant AND m.erased_at IS NULL
     AND m.id IN (SELECT l.email_id FROM crm.logged_email_party l
                   WHERE l.tenant_id = erase_tenant AND l.party_id = erase_subject.party_id);
  GET DIAGNOSTICS emails = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object('crm.interaction', interactions,
                                       'crm.import_row', import_rows,
                                       'crm.external_reference', references_cleared,
                                       'crm.logged_email', emails);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA crm FROM owner_crm_erase_subject;

REVOKE SELECT (logged_email_id) ON crm.interaction FROM owner_crm_erase_subject;
REVOKE SELECT (tenant_id, email_id, name), UPDATE (name) ON crm.logged_email_file
  FROM owner_crm_erase_subject;
