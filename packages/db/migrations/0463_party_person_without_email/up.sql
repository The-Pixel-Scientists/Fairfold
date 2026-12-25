-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0463, up: a person on the shared record may have no email address
-- (ADR 0090). Until now an address was required, so somebody who gives by
-- cheque or pays a subscription in cash could not be on the record at all.
-- Somebody with no address has a name, and has no account, since an account
-- is reached by its address.
--
-- For a self-hoster with a large table: putting the search column back
-- rewrites party.person under an exclusive lock held until commit, as
-- migration 0050 did.

ALTER TABLE party.person
  ALTER COLUMN email DROP NOT NULL,
  ADD CONSTRAINT person_without_email
    CHECK (email IS NOT NULL OR (user_id IS NULL AND family_name IS NOT NULL));

-- The same words as before, with no address read as none: a null would have
-- left the person out of every search. PostgreSQL 16 cannot change the
-- expression of a generated column in place.
ALTER TABLE party.person DROP COLUMN search_vector;
ALTER TABLE party.person
  ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (pg_catalog.to_tsvector('pg_catalog.simple'::regconfig,
      COALESCE(given_name, '') || ' ' || COALESCE(family_name, '') || ' '
        || CASE WHEN email IS NULL OR email LIKE '%@erased.invalid' THEN '' ELSE email END)) STORED;
CREATE INDEX person_search_vector
  ON party.person USING gin (search_vector);

-- Staff may add an address where there is none. One that is there is the
-- person's own: they sign in with it, so no request changes it.
CREATE FUNCTION party.keep_email()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user = 'app_api' THEN
    RAISE EXCEPTION 'An email address that is on the record is not changed by a request.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION party.keep_email() FROM PUBLIC;
CREATE TRIGGER keep_email BEFORE UPDATE OF email ON party.person
  FOR EACH ROW WHEN (OLD.email IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email)
  EXECUTE FUNCTION party.keep_email();

GRANT UPDATE (email) ON party.person TO app_api;
