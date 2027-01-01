-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- When the funder's own fields on an application or grant last changed
-- (#1123), so the API can refuse a save made from an older copy of them
-- (ADR 0089). The application's updated_at moves with every stage and status,
-- which alters no field. Empty until a field changes after this. It names nobody.

ALTER TABLE grants.application ADD COLUMN custom_changed_at timestamptz;

CREATE FUNCTION grants.set_custom_changed_at()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.custom_changed_at := pg_catalog.now();
  RETURN NEW;
END
$function$;

CREATE TRIGGER set_custom_changed_at BEFORE UPDATE ON grants.application
  FOR EACH ROW WHEN (OLD.custom IS DISTINCT FROM NEW.custom)
  EXECUTE FUNCTION grants.set_custom_changed_at();
