-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0130, down: back to the five UK registers and a postcode on
-- every address. It refuses while any row uses another register, a longer
-- or wider number, or an empty postcode: those rows must be changed first.

ALTER TABLE party.organisation_snapshot
  DROP CONSTRAINT organisation_snapshot_identifiers,
  ADD CONSTRAINT organisation_snapshot_identifiers CHECK (
    jsonb_typeof(identifiers) = 'array'
    AND NOT jsonb_path_exists(identifiers, '$[*] ? (@.type() != "object"
      || !(@.scheme.type() == "string"
           && @.scheme like_regex "^(GB-CHC|GB-SC|GB-NIC|GB-COH|GB-MPR)$")
      || !(@.identifier.type() == "string" && @.identifier like_regex "^[A-Z0-9()]{1,30}$")
      || !(@.verifiedAt.type() == "null" || @.verifiedAt.type() == "string"
           && @.verifiedAt like_regex "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$"))')
    AND NOT jsonb_path_exists(identifiers, '$[*] ? (@.type() == "object").keyvalue()
      ? (@.key != "scheme" && @.key != "identifier" && @.key != "verifiedAt")')),
  DROP CONSTRAINT organisation_snapshot_postcode,
  ADD CONSTRAINT organisation_snapshot_postcode CHECK (CASE
    WHEN address_country_code = 'GB'
      THEN address_postcode ~ '^([A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}|GIR 0AA)$'
    ELSE address_postcode ~ '^[A-Za-z0-9][A-Za-z0-9 -]*$' END);

ALTER TABLE party.organisation
  DROP CONSTRAINT organisation_postcode,
  ADD CONSTRAINT organisation_postcode CHECK (CASE
    WHEN address_country_code = 'GB'
      THEN address_postcode ~ '^([A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}|GIR 0AA)$'
    ELSE address_postcode ~ '^[A-Za-z0-9][A-Za-z0-9 -]*$' END);

ALTER TABLE party.organisation_identifier
  DROP CONSTRAINT organisation_identifier_scheme_check,
  DROP CONSTRAINT organisation_identifier_identifier_check,
  ADD CONSTRAINT organisation_identifier_scheme_check
    CHECK (scheme IN ('GB-CHC', 'GB-SC', 'GB-NIC', 'GB-COH', 'GB-MPR')),
  ADD CONSTRAINT organisation_identifier_identifier_check
    CHECK (identifier ~ '^[A-Z0-9()]{1,30}$');
