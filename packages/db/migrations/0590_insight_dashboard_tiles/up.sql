-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0590 (ADR 0140): a dashboard's tile can be a headline figure or a
-- heat map as well as a chart or a table, and a headline figure can have a
-- target. A target is what the figure should reach, in the units it is shown
-- in, whether more or less is better, and how far off still counts as close.
-- Like the rest of a tile it holds no figure of the organisation's: the
-- rating is worked out on the page each time the dashboard opens.

ALTER TABLE insight.dashboard_tile
  DROP CONSTRAINT dashboard_tile_chart_check,
  ADD CONSTRAINT dashboard_tile_chart_check
    CHECK (chart IN ('figure', 'bar', 'heat', 'table')),
  ADD COLUMN target_value numeric(15, 2) CHECK (target_value >= 0),
  ADD COLUMN target_better text CHECK (target_better IN ('higher', 'lower')),
  ADD COLUMN target_within integer CHECK (target_within BETWEEN 0 AND 100),
  ADD CONSTRAINT dashboard_tile_target CHECK (
    num_nulls(target_value, target_better, target_within) IN (0, 3)
    AND (target_value IS NULL OR chart = 'figure')
  );

GRANT INSERT (target_value, target_better, target_within)
   ON insight.dashboard_tile TO app_api;
