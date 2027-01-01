-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0642, up: an archived team can be restored (issue 1159).
--
-- 0099 made archiving final, so a team archived by mistake left the records
-- only it could reach with nobody. An archived team still takes no other
-- change. Restoring one clears when and by whom it was archived, which the
-- audit log keeps, and its members and access rows count again.

CREATE OR REPLACE FUNCTION app.keep_team_archive()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.archived_by IS NOT NULL THEN
    IF NEW.archived_by IS NOT NULL OR NEW.name IS DISTINCT FROM OLD.name THEN
      RAISE EXCEPTION 'An archived team cannot be changed.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    NEW.archived_at := NULL;
  ELSIF NEW.archived_by IS NOT NULL THEN
    NEW.archived_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
