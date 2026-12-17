-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0311, down: no dashboards.

DROP TABLE insight.dashboard_tile;
DROP TABLE insight.dashboard;
