-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0221, down: remove the per-client and per-agent limits. The
-- limits every member has still apply.

REVOKE INSERT (calls_per_hour), UPDATE (calls_per_hour) ON connect.agent_client FROM app_api;
ALTER TABLE connect.agent_client DROP COLUMN calls_per_hour;

REVOKE INSERT (requests_per_minute), UPDATE (requests_per_minute)
    ON connect.api_client FROM app_api;
ALTER TABLE connect.api_client DROP COLUMN requests_per_minute;
