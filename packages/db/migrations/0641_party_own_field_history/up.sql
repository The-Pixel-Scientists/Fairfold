-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0641, up: value history keeps the funder's own fields too
-- (issue 1156).
--
-- A change to an organisation's or a person's value for a field the funder
-- defined (0261, 0320) writes a party.value_history row whose field_id is
-- `organisation.custom.<key>` or `person.custom.<key>`. The values are kept as
-- words, so a choice reads the same after the funder takes it off its list.
--
-- A person's values are their personal data, so erasure clears them here as
-- it does on the record. As in 0320, a trigger does it rather than a new
-- copy of party.erase_party() (0049): that function marks the person's
-- email, and the rows go in the same statement, with its own rights.

ALTER TABLE party.value_history DROP CONSTRAINT value_history_field_id_check;
ALTER TABLE party.value_history ADD CONSTRAINT value_history_field_id_check CHECK (
  field_id IN (
    'organisation.name', 'organisation.legal_form', 'organisation.address_line1',
    'organisation.address_line2', 'organisation.address_town', 'organisation.address_postcode',
    'organisation.address_country_code', 'organisation.website', 'organisation.identifier',
    'person.given_name', 'person.family_name', 'person.email', 'person.phone')
  OR field_id ~ '^(organisation|person)\.custom\.[a-z][a-z0-9_]{1,39}$'
);

CREATE FUNCTION party.clear_erased_custom_history()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  UPDATE party.value_history h
     SET old_value = NULL, new_value = NULL
   WHERE h.tenant_id = NEW.tenant_id AND h.party_id = NEW.id
     AND h.field_id LIKE 'person.custom.%'
     AND (h.old_value IS NOT NULL OR h.new_value IS NOT NULL);
  RETURN NULL;
END
$function$;

CREATE TRIGGER clear_erased_custom_history AFTER UPDATE OF email ON party.person
  FOR EACH ROW
  WHEN (NEW.email = NEW.id::text || '@erased.invalid' AND NEW.email IS DISTINCT FROM OLD.email)
  EXECUTE FUNCTION party.clear_erased_custom_history();
