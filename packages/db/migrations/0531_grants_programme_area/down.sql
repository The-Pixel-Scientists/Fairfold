-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0531, down: no check of which grants fit before sign-in, and no
-- area on a programme. Every area written is lost.

DROP FUNCTION grants.public_round_checks(text);
REVOKE SELECT (applicants) ON grants.round_entry FROM owner_grants_public_open_rounds;
DROP TABLE grants.programme_area;
