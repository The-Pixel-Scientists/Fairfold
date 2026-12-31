-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0632, down: the waiting period counts Monday to Friday in UTC, as
-- migration 0143 has it.

CREATE OR REPLACE FUNCTION finance.add_working_days(start timestamptz, days integer)
  RETURNS timestamptz
  LANGUAGE plpgsql
  IMMUTABLE
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  result timestamptz := start;
  added integer := 0;
BEGIN
  IF days IS NULL OR days < 0 OR days > 366 THEN
    RAISE EXCEPTION 'The number of working days must be from 0 to 366.'
      USING ERRCODE = 'check_violation';
  END IF;
  WHILE added < days LOOP
    result := result + interval '1 day';
    IF pg_catalog.date_part('isodow', result AT TIME ZONE 'UTC') < 6 THEN
      added := added + 1;
    END IF;
  END LOOP;
  RETURN result;
END
$function$;
