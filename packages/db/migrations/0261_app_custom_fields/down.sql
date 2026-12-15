-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0261, down: drop the tenant's own fields, every record's values
-- for them, and app_api's right to set either.

REVOKE UPDATE (custom) ON grants.application FROM app_api;
REVOKE UPDATE (custom) ON party.organisation FROM app_api;
REVOKE UPDATE (custom_fields) ON app.tenant FROM app_api;
ALTER TABLE grants.application DROP COLUMN custom;
ALTER TABLE party.organisation DROP COLUMN custom;
ALTER TABLE app.tenant DROP COLUMN custom_fields;
