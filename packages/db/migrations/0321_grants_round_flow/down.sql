-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0321, down: drop the moves waiting for sign-off and rounds' flows.

DROP TABLE grants.stage_move;
DROP FUNCTION grants.check_stage_move_change();
REVOKE UPDATE (flow) ON grants.round FROM app_api;
ALTER TABLE grants.round DROP COLUMN flow;
