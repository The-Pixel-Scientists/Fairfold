-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Refuses while a segment filters by an own field: taking `own_field` away
-- would leave that segment's definition outside the closed list.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM crm.segment
     WHERE jsonb_path_exists(definition, 'lax $.* ? (@.field == "own_field")')
  ) THEN
    RAISE EXCEPTION 'A segment filters by one of the funder''s own fields; change or remove it first.';
  END IF;
END
$$;

ALTER TABLE crm.segment DROP CONSTRAINT segment_definition_filters;
ALTER TABLE crm.segment ADD CONSTRAINT segment_definition_filters CHECK (
  jsonb_typeof(definition) = 'object'
  AND jsonb_array_length(jsonb_path_query_array(definition, '$.keyvalue()')) BETWEEN 1 AND 10
  AND NOT jsonb_path_exists(definition, 'strict $.keyvalue() ? (!(@.key like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$") || @.value.type() != "object")')
  AND NOT jsonb_path_exists(definition, 'strict $.* ? (@.type() == "object").keyvalue() ? (!(@.key like_regex "^(field|operator|value)$"))')
  AND NOT jsonb_path_exists(definition, 'lax $.* ? (@.field.type() != "string" || @.operator.type() != "string" || @.value.type() != "string" || !(@.field like_regex "^(kind|status|legal_form|identifier_scheme|list|contact_for|interaction_kind|last_interaction|relationship|created)$") || !(@.operator like_regex "^(eq|ne|has|lacks|has_verified|before|after)$"))'));
