-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0308, down: no terms of office or attendance. Both are lost.

DROP TABLE governance.meeting_attendance;
REVOKE INSERT (term_ends_on), UPDATE (term_ends_on) ON governance.board_member FROM app_api;
ALTER TABLE governance.board_member
  DROP CONSTRAINT board_member_term_ends,
  DROP COLUMN term_ends_on;
