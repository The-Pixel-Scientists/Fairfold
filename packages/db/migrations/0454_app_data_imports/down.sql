-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0454, down: the names of the systems a funder brings data from
-- and its saved matchings are lost. To keep them, restore the backup taken
-- before the rollback (ADR 0003). Stop the API first.

ALTER TABLE app.tenant_role NO FORCE ROW LEVEL SECURITY;
UPDATE app.tenant_role SET permissions = array_remove(permissions, 'platform.imports.use')
 WHERE 'platform.imports.use' = ANY (permissions);
ALTER TABLE app.tenant_role FORCE ROW LEVEL SECURITY;

DROP TABLE app.import_matching;
DROP TABLE app.import_source;
