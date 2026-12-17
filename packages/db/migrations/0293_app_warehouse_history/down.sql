-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0293, down: the warehouse keeps no history.

DROP TABLE app.warehouse_version;
DROP FUNCTION app.keep_warehouse_version();
