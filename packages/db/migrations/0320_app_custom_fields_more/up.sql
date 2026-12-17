-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0320, up: the funder's own fields on more records, and room for
-- more and longer values (packages/domain/src/platform/fields.ts).
--
-- party.person.custom holds a person's values for fields on people. Those
-- values are the person's personal data: the field definition is classified
-- `personal`, the column is classified personal, subject access exports it,
-- and erasure clears it. party.erase_party() (0049) blanks a person's names
-- and sets their email to `<id>@erased.invalid`; rather than redefine that
-- function, a trigger clears `custom` on any row whose email is that mark,
-- so an erased person's values go in the same statement and can never be
-- written back.
--
-- grants.programme.custom holds a programme's values: facts about the
-- funder's own programme, never about a person.
--
-- Long text and more fields need more room, so the size checks on the
-- definitions and on the values of organisations and applications grow.

ALTER TABLE app.tenant DROP CONSTRAINT tenant_custom_fields;
ALTER TABLE app.tenant
  ADD CONSTRAINT tenant_custom_fields CHECK (
    jsonb_typeof(custom_fields) = 'object' AND octet_length(custom_fields::text) <= 262144
  );

ALTER TABLE party.organisation DROP CONSTRAINT organisation_custom;
ALTER TABLE party.organisation
  ADD CONSTRAINT organisation_custom CHECK (
    jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 131072
  );

ALTER TABLE grants.application DROP CONSTRAINT application_custom;
ALTER TABLE grants.application
  ADD CONSTRAINT application_custom CHECK (
    jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 131072
  );

ALTER TABLE party.person
  ADD COLUMN custom jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT person_custom CHECK (
      jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 131072
    );

ALTER TABLE grants.programme
  ADD COLUMN custom jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT programme_custom CHECK (
      jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 131072
    );

CREATE FUNCTION party.clear_erased_custom()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.email = NEW.id::text || '@erased.invalid' THEN
    NEW.custom := '{}'::jsonb;
  END IF;
  RETURN NEW;
END
$function$;

CREATE TRIGGER clear_erased_custom BEFORE INSERT OR UPDATE ON party.person
  FOR EACH ROW EXECUTE FUNCTION party.clear_erased_custom();

GRANT UPDATE (custom) ON party.person TO app_api;
GRANT UPDATE (custom) ON grants.programme TO app_api;

-- A person's own values are personal data, so the subject access export
-- job reads them as app_worker beside the person's other columns (0044).
GRANT SELECT (custom) ON party.person TO app_worker;
