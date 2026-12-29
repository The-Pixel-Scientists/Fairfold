-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0585, up: a permission of its own for How grants are doing and
-- the Scorecard (issue 569).
--
-- Until now both opened with the right to read every application. They now
-- open with grants.progress.read, which shows the figures and opens nothing
-- behind them, so an analyst can have it. A role a funder changed or made is
-- kept as its own list, so each one that read applications gains the new
-- permission here and nobody loses the pages. A funder that changed its
-- Analyst role keeps its own choice, and can tick the new permission.

ALTER TABLE app.tenant_role NO FORCE ROW LEVEL SECURITY;
UPDATE app.tenant_role
   SET permissions = array_append(permissions, 'grants.progress.read')
 WHERE 'grants.applications.read' = ANY (permissions)
   AND NOT 'grants.progress.read' = ANY (permissions);
ALTER TABLE app.tenant_role FORCE ROW LEVEL SECURITY;
