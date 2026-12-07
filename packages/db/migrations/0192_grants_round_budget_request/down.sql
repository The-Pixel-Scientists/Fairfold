-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0192, down: rounds no longer say whether applicants give a
-- budget. Budget lines applicants wrote stay, as lines of their application.

REVOKE INSERT (budget_request), UPDATE (budget_request) ON grants.round FROM app_api;
ALTER TABLE grants.round DROP COLUMN budget_request;
