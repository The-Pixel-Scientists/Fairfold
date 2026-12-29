-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0590, down: a tile is a bar chart or a table again, and targets
-- are lost. A headline figure or a heat map becomes a table, which shows the
-- same figures.

ALTER TABLE insight.dashboard_tile
  DROP CONSTRAINT dashboard_tile_target,
  DROP COLUMN target_value,
  DROP COLUMN target_better,
  DROP COLUMN target_within,
  DROP CONSTRAINT dashboard_tile_chart_check;
-- Every organisation's tiles, so past the policies for this one statement.
ALTER TABLE insight.dashboard_tile NO FORCE ROW LEVEL SECURITY;
UPDATE insight.dashboard_tile SET chart = 'table' WHERE chart IN ('figure', 'heat');
ALTER TABLE insight.dashboard_tile FORCE ROW LEVEL SECURITY;
ALTER TABLE insight.dashboard_tile
  ADD CONSTRAINT dashboard_tile_chart_check CHECK (chart IN ('bar', 'table'));
