-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0216, down: budget lines are inserted and deleted again, never
-- changed in place.

REVOKE UPDATE (actual_minor) ON grants.budget_line FROM app_api;
SELECT app.deny_command('grants.budget_line', 'UPDATE');
