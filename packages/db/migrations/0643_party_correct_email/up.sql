-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0643, up: staff can correct the email address of somebody who has
-- no account (issue 1182).
--
-- 0463 refused every change by a request to an address that is on a record,
-- because people sign in with it. Somebody with no account does not, so a
-- typing slip could never be put right and their letters went to a stranger.
-- With an account the address stays theirs alone to change.

CREATE OR REPLACE FUNCTION party.keep_email()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user = 'app_api' AND (OLD.user_id IS NOT NULL OR NEW.email IS NULL) THEN
    RAISE EXCEPTION 'An email address that somebody signs in with is not changed by a request.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$function$;
