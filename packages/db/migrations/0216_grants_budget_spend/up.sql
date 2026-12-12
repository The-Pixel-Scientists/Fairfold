-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0216, up: a grantee reports what it has spent against each
-- line of its budget, from the portal, once its award is released.
--
-- Staff still replace a budget whole, inserting and deleting its lines
-- (migration 0132). The one change made in place is the amount actually
-- spent on a line, which is all app_api may update; the API checks that
-- the award is released and not closed, and that the line is the caller's.

DROP POLICY deny_update ON grants.budget_line;
GRANT UPDATE (actual_minor) ON grants.budget_line TO app_api;
