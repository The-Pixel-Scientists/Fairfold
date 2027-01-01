-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0732, down.

REVOKE UPDATE (grants_changed_at) ON crm.logged_email FROM app_api;
DROP POLICY deny_update ON crm.logged_email;
SELECT app.deny_command('crm.logged_email', 'UPDATE');
ALTER TABLE crm.logged_email DROP COLUMN grants_changed_at;
