-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0320, down: drop the values on people and programmes, and put
-- the size checks back as 0261 made them.

REVOKE SELECT (custom) ON party.person FROM app_worker;
REVOKE UPDATE (custom) ON grants.programme FROM app_api;
REVOKE UPDATE (custom) ON party.person FROM app_api;
DROP TRIGGER clear_erased_custom ON party.person;
DROP FUNCTION party.clear_erased_custom();
ALTER TABLE grants.programme DROP COLUMN custom;
ALTER TABLE party.person DROP COLUMN custom;

ALTER TABLE grants.application DROP CONSTRAINT application_custom;
ALTER TABLE grants.application
  ADD CONSTRAINT application_custom CHECK (
    jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 32768
  );
ALTER TABLE party.organisation DROP CONSTRAINT organisation_custom;
ALTER TABLE party.organisation
  ADD CONSTRAINT organisation_custom CHECK (
    jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 32768
  );
ALTER TABLE app.tenant DROP CONSTRAINT tenant_custom_fields;
ALTER TABLE app.tenant
  ADD CONSTRAINT tenant_custom_fields CHECK (
    jsonb_typeof(custom_fields) = 'object' AND octet_length(custom_fields::text) <= 65536
  );
