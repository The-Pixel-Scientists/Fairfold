-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0730, down: the function of migration 0651 again.

DROP TRIGGER forget_earlier_values ON volunteers.evidence;
DROP TRIGGER forget_earlier_values ON volunteers.hours;

CREATE OR REPLACE FUNCTION volunteers.forget_earlier()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  DELETE FROM app.earlier_value AS e
   WHERE e.tenant_id = NEW.tenant_id
     AND e.entity_id IN (SELECT c.id FROM volunteers.expense_claim AS c
                          WHERE c.tenant_id = NEW.tenant_id AND c.volunteer_id = NEW.id);
  RETURN NULL;
END
$function$;
