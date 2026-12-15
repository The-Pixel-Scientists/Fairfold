-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0261, up: fields a funder defines for itself (issue 180).
--
-- app.tenant.custom_fields holds the definitions, as
-- {"fields": [{"key", "label", "help", "type", "records", "classification",
-- "options"}]} (packages/domain/src/platform/fields.ts). Each record keeps
-- its values in its own `custom` column, keyed by the field's key:
-- party.organisation.custom for organisations, grants.application.custom
-- for grants. The database checks the shape only, an object of bounded
-- size; the API checks every key and value against the definitions.
--
-- A field holds facts about an organisation or a grant, never about a
-- person, so the values are internal. Removing a field keeps its values,
-- unread, so adding it back brings them back. A merge of organisations keeps
-- the survivor's values, as it keeps the survivor's other columns.
--
-- app_api writes the definitions with a platform.tenant config version and
-- an audit event, and the values with an audit event, in the same
-- transaction (rules 4 and 10).

ALTER TABLE app.tenant
  ADD COLUMN custom_fields jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT tenant_custom_fields CHECK (
      jsonb_typeof(custom_fields) = 'object' AND octet_length(custom_fields::text) <= 65536
    );

ALTER TABLE party.organisation
  ADD COLUMN custom jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT organisation_custom CHECK (
      jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 32768
    );

ALTER TABLE grants.application
  ADD COLUMN custom jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT application_custom CHECK (
      jsonb_typeof(custom) = 'object' AND octet_length(custom::text) <= 32768
    );

GRANT UPDATE (custom_fields) ON app.tenant TO app_api;
GRANT UPDATE (custom) ON party.organisation TO app_api;
GRANT UPDATE (custom) ON grants.application TO app_api;
