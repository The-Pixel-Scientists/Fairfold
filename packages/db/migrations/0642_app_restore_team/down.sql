-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0642, down: archiving a team is final again, as in 0099. A team
-- restored meanwhile stays in use.

CREATE OR REPLACE FUNCTION app.keep_team_archive()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.archived_by IS NOT NULL THEN
    RAISE EXCEPTION 'An archived team cannot be changed.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.archived_by IS NOT NULL THEN
    NEW.archived_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
