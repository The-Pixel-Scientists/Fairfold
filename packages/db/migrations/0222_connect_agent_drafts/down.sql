-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0222, down: remove agents' drafts.

DROP TABLE connect.agent_draft;
DROP FUNCTION connect.check_agent_draft();
