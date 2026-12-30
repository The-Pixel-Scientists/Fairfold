-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0585, down: every role a funder keeps loses the permission for
-- How grants are doing and the Scorecard. Both open again for anyone who
-- reads applications, and for nobody else. Stop the API first.

ALTER TABLE app.tenant_role NO FORCE ROW LEVEL SECURITY;
UPDATE app.tenant_role SET permissions = array_remove(permissions, 'grants.progress.read')
 WHERE 'grants.progress.read' = ANY (permissions);
ALTER TABLE app.tenant_role FORCE ROW LEVEL SECURITY;
