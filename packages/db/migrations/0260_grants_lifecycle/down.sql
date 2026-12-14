-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0260, down: no lifecycle statuses or staff roles on grants. The
-- register's own status, worked out from the records, stays.

DROP TABLE grants.grant_role;
DROP TABLE grants.grant_status;
