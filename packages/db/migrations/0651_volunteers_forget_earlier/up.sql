-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0651, up: what an expense claim said before it was changed goes
-- when the volunteer's record is cleared (ADR 0076, ADR 0141).
--
-- A claim that is sent back and changed now keeps its earlier note, details
-- and the reason it was sent back in app.earlier_value. A claim is never
-- deleted, and volunteers.clear_due_records() empties the words it still
-- holds, so the earlier ones go at the same moment. An erased person's go
-- with every other row about them. It runs as whoever clears the record,
-- which is the retention sweep alone.

CREATE FUNCTION volunteers.forget_earlier()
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
REVOKE ALL ON FUNCTION volunteers.forget_earlier() FROM PUBLIC;

CREATE TRIGGER forget_earlier AFTER UPDATE OF cleared_at ON volunteers.volunteer
  FOR EACH ROW WHEN (OLD.cleared_at IS NULL AND NEW.cleared_at IS NOT NULL)
  EXECUTE FUNCTION volunteers.forget_earlier();
