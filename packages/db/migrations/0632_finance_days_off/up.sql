-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0632, up: the waiting period for new bank details passes the
-- funder's days off.
--
-- It counted Monday to Friday, so over Christmas or Easter the time people
-- have to notice a false change was shorter by the days the office was shut.
-- Funders have recorded their days off since migration 0382, as dates in their
-- own time zone, so the days are now counted there too. Details already
-- approved keep the day they were given.

CREATE OR REPLACE FUNCTION finance.add_working_days(start timestamptz, days integer)
  RETURNS timestamptz
  LANGUAGE plpgsql
  STABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  result timestamptz := start;
  added integer := 0;
  zone text;
  off date[];
  day date;
BEGIN
  IF days IS NULL OR days < 0 OR days > 366 THEN
    RAISE EXCEPTION 'The number of working days must be from 0 to 366.'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT t.timezone, t.days_off INTO zone, off
    FROM app.tenant t WHERE t.id = app.current_tenant_id();
  WHILE added < days LOOP
    result := result + interval '1 day';
    day := (result AT TIME ZONE coalesce(zone, 'UTC'))::date;
    IF pg_catalog.date_part('isodow', day) < 6
       AND NOT day = ANY (coalesce(off, '{}')) THEN
      added := added + 1;
    END IF;
  END LOOP;
  RETURN result;
END
$function$;
