-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Segments may filter organisations by the funder's own list and yes-or-no
-- fields (#180): as migration 0301, with `own_field` added to the closed
-- list of fields. The filter's value names the field and the choice; which
-- fields may be used is the tenant's own definition, checked when members
-- are worked out.
ALTER TABLE crm.segment DROP CONSTRAINT segment_definition_filters;
ALTER TABLE crm.segment ADD CONSTRAINT segment_definition_filters CHECK (
  jsonb_typeof(definition) = 'object'
  AND jsonb_array_length(jsonb_path_query_array(definition, '$.keyvalue()')) BETWEEN 1 AND 10
  AND NOT jsonb_path_exists(definition, 'strict $.keyvalue() ? (!(@.key like_regex "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$") || @.value.type() != "object")')
  AND NOT jsonb_path_exists(definition, 'strict $.* ? (@.type() == "object").keyvalue() ? (!(@.key like_regex "^(field|operator|value)$"))')
  AND NOT jsonb_path_exists(definition, 'lax $.* ? (@.field.type() != "string" || @.operator.type() != "string" || @.value.type() != "string" || !(@.field like_regex "^(kind|status|legal_form|identifier_scheme|list|contact_for|interaction_kind|last_interaction|relationship|created|own_field)$") || !(@.operator like_regex "^(eq|ne|has|lacks|has_verified|before|after)$"))'));
