-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0380, down: no days off; deadlines move past weekends only.

REVOKE UPDATE (days_off) ON app.tenant FROM app_api;
ALTER TABLE app.tenant DROP COLUMN days_off;
