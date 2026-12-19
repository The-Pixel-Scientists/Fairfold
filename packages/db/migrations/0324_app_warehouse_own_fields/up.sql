-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0324, up: the warehouse reads the funder's own field
-- definitions (#180), so a list or yes-or-no field on organisations or
-- grants reaches brg_organisation_field and brg_application_field with its
-- name and its choices' words. The values already come from
-- party.organisation and grants.application, which app_warehouse reads.
GRANT SELECT (custom_fields) ON app.tenant TO app_warehouse;
