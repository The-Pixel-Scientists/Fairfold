-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0221, up: a limit for each API client and each agent's
-- connections, set by an administrator (issue #128).
--
-- An API client may make requests_per_minute requests a minute, counted by
-- the request limits beside every member's own (ADR 0044). An agent's
-- connections may each make calls_per_hour tool calls an hour, counted from
-- connect.agent_call. Both start at a default that suits a script or an
-- assistant used by one person, and stay under the limit every signed-in
-- user has, so a limit here only ever narrows.

ALTER TABLE connect.api_client
  ADD COLUMN requests_per_minute integer NOT NULL DEFAULT 120
    CONSTRAINT api_client_requests_per_minute CHECK (requests_per_minute BETWEEN 1 AND 300);
GRANT INSERT (requests_per_minute), UPDATE (requests_per_minute)
   ON connect.api_client TO app_api;

ALTER TABLE connect.agent_client
  ADD COLUMN calls_per_hour integer NOT NULL DEFAULT 200
    CONSTRAINT agent_client_calls_per_hour CHECK (calls_per_hour BETWEEN 1 AND 2000);
GRANT INSERT (calls_per_hour), UPDATE (calls_per_hour) ON connect.agent_client TO app_api;
