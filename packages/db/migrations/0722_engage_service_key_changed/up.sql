-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0722, up: when the key to the mailing service was last given.
-- The worker writes to the link's row each time it talks to the service, so
-- the row's own time would refuse a member's new key because of the worker's
-- work (ADR 0089). It names nobody.

ALTER TABLE engage.service_link
  ADD COLUMN key_changed_at timestamptz NOT NULL DEFAULT now();

CREATE FUNCTION engage.note_service_key_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.key_changed_at := now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER note_service_key_change BEFORE UPDATE ON engage.service_link
  FOR EACH ROW WHEN (NEW.sealed_secret IS DISTINCT FROM OLD.sealed_secret)
  EXECUTE FUNCTION engage.note_service_key_change();

GRANT SELECT (key_changed_at) ON engage.service_link TO app_api;
