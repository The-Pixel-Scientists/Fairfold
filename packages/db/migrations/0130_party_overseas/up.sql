-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0130, up: organisations registered outside the UK. An
-- identifier's scheme may be any org-id.guide list code (a country code, or
-- XI or XM, a hyphen, then the register's code, such as US-EIN), not only
-- the five UK registers, and its number may hold the dots, slashes,
-- underscores and hyphens other registers use, up to 40 characters. The
-- party contract still checks each UK register's numbers in full; others are
-- checked for shape. An address outside the UK may have no postcode, since
-- many countries have none. Organisation snapshots follow the same rules.

ALTER TABLE party.organisation_identifier
  DROP CONSTRAINT organisation_identifier_scheme_check,
  DROP CONSTRAINT organisation_identifier_identifier_check,
  ADD CONSTRAINT organisation_identifier_scheme_check
    CHECK (scheme ~ '^([A-Z]{2}|X[IM])-[A-Z0-9_]{2,20}$'),
  ADD CONSTRAINT organisation_identifier_identifier_check
    CHECK (identifier ~ '^[A-Z0-9][A-Z0-9()./_-]{0,39}$');

ALTER TABLE party.organisation
  DROP CONSTRAINT organisation_postcode,
  ADD CONSTRAINT organisation_postcode CHECK (CASE
    WHEN address_country_code = 'GB'
      THEN address_postcode ~ '^([A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}|GIR 0AA)$'
    ELSE address_postcode = '' OR address_postcode ~ '^[A-Za-z0-9][A-Za-z0-9 -]*$' END);

ALTER TABLE party.organisation_snapshot
  DROP CONSTRAINT organisation_snapshot_postcode,
  ADD CONSTRAINT organisation_snapshot_postcode CHECK (CASE
    WHEN address_country_code = 'GB'
      THEN address_postcode ~ '^([A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}|GIR 0AA)$'
    ELSE address_postcode = '' OR address_postcode ~ '^[A-Za-z0-9][A-Za-z0-9 -]*$' END),
  DROP CONSTRAINT organisation_snapshot_identifiers,
  ADD CONSTRAINT organisation_snapshot_identifiers CHECK (
    jsonb_typeof(identifiers) = 'array'
    AND NOT jsonb_path_exists(identifiers, '$[*] ? (@.type() != "object"
      || !(@.scheme.type() == "string"
           && @.scheme like_regex "^([A-Z]{2}|X[IM])-[A-Z0-9_]{2,20}$")
      || !(@.identifier.type() == "string"
           && @.identifier like_regex "^[A-Z0-9][A-Z0-9()./_-]{0,39}$")
      || !(@.verifiedAt.type() == "null" || @.verifiedAt.type() == "string"
           && @.verifiedAt like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$"))')
    AND NOT jsonb_path_exists(identifiers, '$[*] ? (@.type() == "object").keyvalue()
      ? (@.key != "scheme" && @.key != "identifier" && @.key != "verifiedAt")'));
