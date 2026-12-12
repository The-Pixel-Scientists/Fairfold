-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0197, down: rounds no longer say whether applicants give their
-- countries. Countries applicants gave stay, as their application's.

REVOKE INSERT (countries_request), UPDATE (countries_request) ON grants.round FROM app_api;
ALTER TABLE grants.round DROP COLUMN countries_request;
