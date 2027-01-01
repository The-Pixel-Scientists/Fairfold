-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0730, up: what hours said before they were changed, and which
-- reference or check a record was of, are kept in app.earlier_value (ADR
-- 0141). They go with the entry when it is removed, and with the volunteer's
-- record when it is cleared, as a claim's already do (migration 0651).

CREATE OR REPLACE FUNCTION volunteers.forget_earlier()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  DELETE FROM app.earlier_value AS e
   WHERE e.tenant_id = NEW.tenant_id
     AND (e.entity_id IN (SELECT c.id FROM volunteers.expense_claim AS c
                           WHERE c.tenant_id = NEW.tenant_id AND c.volunteer_id = NEW.id)
          OR e.entity_id IN (SELECT h.id FROM volunteers.hours AS h
                              WHERE h.tenant_id = NEW.tenant_id AND h.volunteer_id = NEW.id));
  RETURN NULL;
END
$function$;

CREATE TRIGGER forget_earlier_values AFTER DELETE ON volunteers.hours
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
CREATE TRIGGER forget_earlier_values AFTER DELETE ON volunteers.evidence
  FOR EACH ROW EXECUTE FUNCTION app.forget_earlier_values();
