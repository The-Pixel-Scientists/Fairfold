-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0324, down: the warehouse no longer reads the funder's own field
-- definitions.
REVOKE SELECT (custom_fields) ON app.tenant FROM app_warehouse;
