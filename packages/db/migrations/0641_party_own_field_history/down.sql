-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0641, down: value history keeps only the shipped fields, so the
-- rows for the funder's own fields go.

DROP TRIGGER clear_erased_custom_history ON party.person;
DROP FUNCTION party.clear_erased_custom_history();

ALTER TABLE party.value_history NO FORCE ROW LEVEL SECURITY;
DELETE FROM party.value_history
 WHERE field_id LIKE 'organisation.custom.%' OR field_id LIKE 'person.custom.%';
ALTER TABLE party.value_history FORCE ROW LEVEL SECURITY;

ALTER TABLE party.value_history DROP CONSTRAINT value_history_field_id_check;
ALTER TABLE party.value_history ADD CONSTRAINT value_history_field_id_check CHECK (field_id IN (
    'organisation.name', 'organisation.legal_form', 'organisation.address_line1',
    'organisation.address_line2', 'organisation.address_town', 'organisation.address_postcode',
    'organisation.address_country_code', 'organisation.website', 'organisation.identifier',
    'person.given_name', 'person.family_name', 'person.email', 'person.phone'));
