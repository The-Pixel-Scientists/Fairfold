-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0463, down: every person has an email address again. It stops
-- while anybody has none: an address cannot be made up for them, so add one
-- or erase them first.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM party.person WHERE email IS NULL) THEN
    RAISE EXCEPTION 'Some people have no email address. Add one to each, or erase them, before this rollback.';
  END IF;
END
$check$;

REVOKE UPDATE (email) ON party.person FROM app_api;
DROP TRIGGER keep_email ON party.person;
DROP FUNCTION party.keep_email();

ALTER TABLE party.person DROP COLUMN search_vector;
ALTER TABLE party.person
  ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (pg_catalog.to_tsvector('pg_catalog.simple'::regconfig,
      COALESCE(given_name, '') || ' ' || COALESCE(family_name, '') || ' '
        || CASE WHEN email LIKE '%@erased.invalid' THEN '' ELSE email END)) STORED;
CREATE INDEX person_search_vector
  ON party.person USING gin (search_vector);

ALTER TABLE party.person
  DROP CONSTRAINT person_without_email,
  ALTER COLUMN email SET NOT NULL;
