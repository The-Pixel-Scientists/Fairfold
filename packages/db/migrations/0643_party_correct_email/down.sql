-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0643, down: no request changes an address that is on a record, as
-- in 0463. Addresses corrected meanwhile stay as they are.

CREATE OR REPLACE FUNCTION party.keep_email()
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
