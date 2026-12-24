-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0455, up: a second import updates records and does not repeat
-- them (#387, ADR 0067).
--
-- 1. A reference in another system names the system, from the funder's own
--    list (app.import_source). Two systems may use the same number.
-- 2. An import may fill a reference and the funder's own fields. It keeps
--    the system it came from, what each of that system's words means, and how
--    its dates are written.
-- 3. A row that matches a record by its reference keeps that record, the
--    fields the file would change, and a digest of the record's values as they
--    were compared. The digest is how a confirm sees that someone has changed
--    the record since, and it holds no value.
-- 4. Erasing a person empties the rows that matched them too, digest included.

-- 1.
ALTER TABLE crm.external_reference
  ADD COLUMN source_id uuid,
  ADD CONSTRAINT external_reference_source CHECK (source_id IS NULL OR system = 'other'),
  ADD CONSTRAINT external_reference_source_id_fkey
    FOREIGN KEY (tenant_id, source_id) REFERENCES app.import_source (tenant_id, id)
    ON DELETE RESTRICT,
  DROP CONSTRAINT external_reference_tenant_id_system_external_id_key,
  ADD CONSTRAINT external_reference_once
    UNIQUE NULLS NOT DISTINCT (tenant_id, system, source_id, external_id);
CREATE INDEX external_reference_source_id ON crm.external_reference (tenant_id, source_id)
  WHERE source_id IS NOT NULL;
GRANT INSERT (source_id) ON crm.external_reference TO app_api;
GRANT SELECT (source_id) ON crm.external_reference TO app_worker;

-- 2.
ALTER TABLE crm.import_job
  ADD COLUMN source_id uuid,
  ADD COLUMN choices jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN dates text NOT NULL DEFAULT 'day_first',
  ADD COLUMN changed_count integer NOT NULL DEFAULT 0,
  ADD COLUMN linked_count integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT import_job_source_id_fkey
    FOREIGN KEY (tenant_id, source_id) REFERENCES app.import_source (tenant_id, id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT import_job_choices CHECK (
    jsonb_typeof(choices) = 'array' AND jsonb_array_length(choices) <= 500
    AND octet_length(choices::text) <= 262144),
  ADD CONSTRAINT import_job_dates CHECK (dates IN ('day_first', 'month_first')),
  ADD CONSTRAINT import_job_results CHECK (
    changed_count >= 0 AND linked_count >= 0
    AND created_count + changed_count + linked_count <= row_count);
CREATE INDEX import_job_source_id ON crm.import_job (tenant_id, source_id)
  WHERE source_id IS NOT NULL;
ALTER TABLE crm.import_job DROP CONSTRAINT import_job_mapping;
ALTER TABLE crm.import_job ADD CONSTRAINT import_job_mapping CHECK (
  jsonb_typeof(column_mapping) = 'object'
  AND jsonb_array_length(jsonb_path_query_array(column_mapping, '$.keyvalue()')) BETWEEN 1 AND 50
  AND NOT jsonb_path_exists(column_mapping, 'strict $.keyvalue() ? (!(@.key like_regex "^([1-9]|[1-4][0-9]|50)$") || @.value.type() != "string" || !(@.value like_regex "^(name|legal_form|address_line1|town|postcode|address_line2|country_code|website|identifier_scheme|identifier|given_name|family_name|email|phone|reference|own[.][a-z][a-z0-9_]{1,39})$"))'));
GRANT INSERT (source_id, choices, dates), UPDATE (changed_count, linked_count)
   ON crm.import_job TO app_api;

CREATE FUNCTION crm.keep_import_inputs()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.source_id, NEW.choices, NEW.dates)
     IS DISTINCT FROM (OLD.source_id, OLD.choices, OLD.dates) THEN
    RAISE EXCEPTION 'An import keeps the system and the matching it started with.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_import_inputs BEFORE UPDATE ON crm.import_job
  FOR EACH ROW EXECUTE FUNCTION crm.keep_import_inputs();

-- 3.
ALTER TABLE crm.import_row
  DROP CONSTRAINT import_row_cells,
  DROP CONSTRAINT import_row_errors;
ALTER TABLE crm.import_row
  ADD CONSTRAINT import_row_cells CHECK (
    jsonb_typeof(cells) = 'object'
    AND NOT jsonb_path_exists(cells, 'strict $.keyvalue() ? (@.value.type() != "string" || !(@.key like_regex "^(name|legal_form|address_line1|town|postcode|address_line2|country_code|website|identifier_scheme|identifier|given_name|family_name|email|phone|reference|own[.][a-z][a-z0-9_]{1,39})$"))')),
  ADD CONSTRAINT import_row_errors CHECK (
    jsonb_typeof(errors) = 'array' AND jsonb_array_length(errors) <= 64
    AND NOT jsonb_path_exists(errors, 'strict $[*] ? (@.type() != "object")')
    AND NOT jsonb_path_exists(errors, 'strict $[*] ? (@.type() == "object").keyvalue() ? (!(@.key like_regex "^(field|code)$"))')
    AND NOT jsonb_path_exists(errors, 'lax $[*] ? (@.field.type() != "string" || @.code.type() != "string" || !(@.field like_regex "^(name|legal_form|address_line1|town|postcode|address_line2|country_code|website|identifier_scheme|identifier|given_name|family_name|email|phone|reference|own[.][a-z][a-z0-9_]{1,39})$") || !(@.code like_regex "^(required|too_long|not_valid|not_in_list|hidden_characters|formula|repeated_in_file|other_kind|unknown_field)$"))'));
ALTER TABLE crm.import_row
  ADD COLUMN matched_party_id uuid,
  ADD COLUMN changed_fields text[] NOT NULL DEFAULT '{}',
  ADD COLUMN compared text,
  ADD COLUMN outcome text,
  ADD CONSTRAINT import_row_matched_party_id_fkey
    FOREIGN KEY (tenant_id, matched_party_id) REFERENCES party.party (tenant_id, id)
    ON DELETE RESTRICT,
  ADD CONSTRAINT import_row_one_match CHECK (
    matched_party_id IS NULL OR duplicate_party_id IS NULL),
  ADD CONSTRAINT import_row_changed_fields CHECK (
    array_ndims(changed_fields) IS DISTINCT FROM 2 AND cardinality(changed_fields) <= 50
    AND array_to_string(changed_fields, ',') ~ '^([a-z][a-z0-9_.]{1,59}(,[a-z][a-z0-9_.]{1,59})*)?$'
    AND (cardinality(changed_fields) = 0 OR num_nonnulls(matched_party_id, duplicate_party_id) = 1)),
  ADD CONSTRAINT import_row_compared CHECK (
    compared IS NULL
    OR (compared ~ '^[0-9a-f]{64}$'
        AND num_nonnulls(matched_party_id, duplicate_party_id) = 1)),
  ADD CONSTRAINT import_row_outcome CHECK (
    outcome IN ('added', 'changed', 'linked', 'left', 'moved_on')
    AND (outcome = 'added') = (created_party_id IS NOT NULL));
ALTER TABLE crm.import_row NO FORCE ROW LEVEL SECURITY;
UPDATE crm.import_row SET outcome = 'added' WHERE created_party_id IS NOT NULL;
ALTER TABLE crm.import_row FORCE ROW LEVEL SECURITY;
CREATE INDEX import_row_matched_party ON crm.import_row (tenant_id, matched_party_id)
  WHERE matched_party_id IS NOT NULL;
DROP TRIGGER refuse_erased_party ON crm.import_row;
CREATE TRIGGER refuse_erased_party
  BEFORE INSERT OR UPDATE OF duplicate_party_id, created_party_id, matched_party_id
  ON crm.import_row
  FOR EACH ROW EXECUTE FUNCTION
    party.refuse_erased_party('duplicate_party_id', 'created_party_id', 'matched_party_id');
GRANT INSERT (matched_party_id, changed_fields, compared) ON crm.import_row TO app_worker;
GRANT UPDATE (outcome) ON crm.import_row TO app_api;

-- What the worker compares a row with.
GRANT SELECT (website, custom) ON party.organisation TO app_worker;
GRANT SELECT (custom_fields, base_currency) ON app.tenant TO app_worker;

-- 4.
GRANT SELECT (matched_party_id), UPDATE (compared) ON crm.import_row TO owner_crm_erase_subject;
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
