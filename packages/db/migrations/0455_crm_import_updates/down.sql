-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0455, down: an import only adds records again. References that
-- name one of the funder's own systems are removed, since two of them may hold
-- the same number, and so are the rows of any import that used the new fields:
-- the records those imports made or changed stay. To keep the rest, restore
-- the backup taken before the rollback (ADR 0003). Stop the API and the worker
-- first.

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

  UPDATE crm.import_row r SET cells = '{}'
   WHERE r.tenant_id = erase_tenant AND r.cells <> '{}'
     AND (r.created_party_id = erase_subject.party_id
          OR r.duplicate_party_id = erase_subject.party_id);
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

REVOKE SELECT (custom_fields, base_currency) ON app.tenant FROM app_worker;
REVOKE SELECT (website, custom) ON party.organisation FROM app_worker;

DROP TRIGGER refuse_erased_party ON crm.import_row;
ALTER TABLE crm.import_row NO FORCE ROW LEVEL SECURITY;
ALTER TABLE crm.import_job NO FORCE ROW LEVEL SECURITY;
ALTER TABLE crm.external_reference NO FORCE ROW LEVEL SECURITY;
DELETE FROM crm.import_row r USING crm.import_job j
 WHERE j.tenant_id = r.tenant_id AND j.id = r.job_id
   AND j.column_mapping::text ~ '"(reference|own[.][a-z0-9_]+)"';
DELETE FROM crm.import_job
 WHERE column_mapping::text ~ '"(reference|own[.][a-z0-9_]+)"';
DELETE FROM crm.external_reference WHERE source_id IS NOT NULL;
ALTER TABLE crm.external_reference FORCE ROW LEVEL SECURITY;
ALTER TABLE crm.import_job FORCE ROW LEVEL SECURITY;
ALTER TABLE crm.import_row FORCE ROW LEVEL SECURITY;

ALTER TABLE crm.import_row
  DROP COLUMN matched_party_id,
  DROP COLUMN changed_fields,
  DROP COLUMN compared,
  DROP COLUMN outcome;
ALTER TABLE crm.import_row
  DROP CONSTRAINT import_row_cells,
  DROP CONSTRAINT import_row_errors;
ALTER TABLE crm.import_row
  ADD CONSTRAINT import_row_cells CHECK (
    jsonb_typeof(cells) = 'object'
    AND NOT jsonb_path_exists(cells, 'strict $.keyvalue() ? (@.value.type() != "string" || !(@.key like_regex "^(name|legal_form|address_line1|town|postcode|address_line2|country_code|website|identifier_scheme|identifier|given_name|family_name|email|phone)$"))')),
  ADD CONSTRAINT import_row_errors CHECK (
    jsonb_typeof(errors) = 'array' AND jsonb_array_length(errors) <= 14
    AND NOT jsonb_path_exists(errors, 'strict $[*] ? (@.type() != "object")')
    AND NOT jsonb_path_exists(errors, 'strict $[*] ? (@.type() == "object").keyvalue() ? (!(@.key like_regex "^(field|code)$"))')
    AND NOT jsonb_path_exists(errors, 'lax $[*] ? (@.field.type() != "string" || @.code.type() != "string" || !(@.field like_regex "^(name|legal_form|address_line1|town|postcode|address_line2|country_code|website|identifier_scheme|identifier|given_name|family_name|email|phone)$") || !(@.code like_regex "^(required|too_long|not_valid|not_in_list|hidden_characters|formula|repeated_in_file)$"))'));
CREATE TRIGGER refuse_erased_party
  BEFORE INSERT OR UPDATE OF duplicate_party_id, created_party_id ON crm.import_row
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('duplicate_party_id', 'created_party_id');

DROP TRIGGER keep_import_inputs ON crm.import_job;
DROP FUNCTION crm.keep_import_inputs();
ALTER TABLE crm.import_job
  DROP CONSTRAINT import_job_results,
  DROP COLUMN source_id,
  DROP COLUMN choices,
  DROP COLUMN dates,
  DROP COLUMN changed_count,
  DROP COLUMN linked_count;
ALTER TABLE crm.import_job DROP CONSTRAINT import_job_mapping;
ALTER TABLE crm.import_job ADD CONSTRAINT import_job_mapping CHECK (
  jsonb_typeof(column_mapping) = 'object'
  AND jsonb_array_length(jsonb_path_query_array(column_mapping, '$.keyvalue()')) BETWEEN 1 AND 50
  AND NOT jsonb_path_exists(column_mapping, 'strict $.keyvalue() ? (!(@.key like_regex "^([1-9]|[1-4][0-9]|50)$") || @.value.type() != "string" || !(@.value like_regex "^(name|legal_form|address_line1|town|postcode|address_line2|country_code|website|identifier_scheme|identifier|given_name|family_name|email|phone)$"))'));

ALTER TABLE crm.external_reference
  DROP CONSTRAINT external_reference_once,
  DROP COLUMN source_id,
  ADD CONSTRAINT external_reference_tenant_id_system_external_id_key
    UNIQUE (tenant_id, system, external_id);
