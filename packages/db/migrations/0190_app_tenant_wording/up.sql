-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0190, up: a tenant's own wording and its default stages.
--
-- Fairfold ships default words for roles, application statuses, outcomes
-- and the like (wordingCatalogue in packages/domain/src/platform/wording.ts).
-- app.tenant.wording holds the ones a tenant has replaced with its own, by
-- catalogue key, such as {"role.programme_manager": "Grants officer"}. A key
-- with no entry shows the shipped default, so an empty object changes
-- nothing. The database checks the shape only: an object of at most 200
-- entries, each key lower case segments joined by dots, each value one line
-- of 1 to 60 characters. The API checks keys against the catalogue and
-- refuses hidden characters; a key the catalogue no longer has is ignored
-- when read.
--
-- app.tenant.default_stages holds the names every new round of the tenant
-- starts with, in order: at most 10, each one line of 1 to 60 characters. An
-- empty list means the shipped default (defaultStageNames in the grants
-- contracts). A round's stages are still changed round by round.
--
-- Neither column holds personal data. app_api writes the platform.tenant
-- config version and the audit event in the same transaction (rules 4 and
-- 10).

ALTER TABLE app.tenant
  ADD COLUMN wording jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT tenant_wording CHECK (CASE WHEN jsonb_typeof(wording) = 'object' THEN
      jsonb_array_length(jsonb_path_query_array(wording, '$.keyvalue()')) <= 200
      AND NOT jsonb_path_exists(wording,
        '$.keyvalue() ? (!(@.key like_regex "^[a-z][a-z0-9_]{0,39}(\\.[a-z][a-z0-9_]{0,39}){1,3}$")
          || @.value.type() != "string"
          || !(@.value like_regex "^.{1,60}$"))')
      ELSE false END),
  ADD COLUMN default_stages jsonb NOT NULL DEFAULT '[]'::jsonb
    CONSTRAINT tenant_default_stages CHECK (CASE WHEN jsonb_typeof(default_stages) = 'array' THEN
      jsonb_array_length(default_stages) <= 10
      AND NOT jsonb_path_exists(default_stages,
        '$[*] ? (@.type() != "string" || !(@ like_regex "^.{1,60}$"))')
      ELSE false END);

GRANT UPDATE (wording, default_stages) ON app.tenant TO app_api;
