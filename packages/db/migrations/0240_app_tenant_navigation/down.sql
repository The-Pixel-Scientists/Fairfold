-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0240, down: drop the tenant's menu layout, and app_api's right
-- to set it. Every tenant goes back to the shipped menu sections.

REVOKE UPDATE (navigation) ON app.tenant FROM app_api;
ALTER TABLE app.tenant DROP COLUMN navigation;
