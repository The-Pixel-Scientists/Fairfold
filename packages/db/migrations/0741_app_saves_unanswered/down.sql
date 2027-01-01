-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0741, down: only a member's POST keeps a key again. The keys of
-- their other saves go, which last a day. Stop the API first.
ALTER TABLE app.idempotency_key NO FORCE ROW LEVEL SECURITY;
DELETE FROM app.idempotency_key WHERE client_id IS NULL AND route_id !~ '^POST ';
ALTER TABLE app.idempotency_key FORCE ROW LEVEL SECURITY;
ALTER TABLE app.idempotency_key
  DROP CONSTRAINT idempotency_key_route_id_check,
  ADD CONSTRAINT idempotency_key_route_id_check CHECK (
    char_length(route_id) <= 200
    AND CASE WHEN client_id IS NULL
      THEN route_id ~ '^POST /(console|portal)(/([a-z0-9]+([-.][a-z0-9]+)*|:[a-z][A-Za-z0-9]*))+$'
      ELSE route_id ~ '^(POST|PUT|PATCH) /console(/([a-z0-9]+([-.][a-z0-9]+)*|:[a-z][A-Za-z0-9]*))+$'
    END);
