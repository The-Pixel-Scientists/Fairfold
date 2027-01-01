-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0741, up: a member's save keeps its key too (ADR 0089, issue
-- #1225). A save can go in and its answer be lost on the way back. The key
-- and its time then show that the record was last changed by that same save,
-- so that the person is not told that somebody else changed it. Like every
-- key it holds no value, and goes after a day.
ALTER TABLE app.idempotency_key
  DROP CONSTRAINT idempotency_key_route_id_check,
  ADD CONSTRAINT idempotency_key_route_id_check CHECK (
    char_length(route_id) <= 200
    AND CASE WHEN client_id IS NULL
      THEN route_id ~ '^(POST|PUT|PATCH) /(console|portal)(/([a-z0-9]+([-.][a-z0-9]+)*|:[a-z][A-Za-z0-9]*))+$'
      ELSE route_id ~ '^(POST|PUT|PATCH) /console(/([a-z0-9]+([-.][a-z0-9]+)*|:[a-z][A-Za-z0-9]*))+$'
    END);
