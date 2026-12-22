-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0413, down: a result and a reported figure name their
-- application alone. Every figure and result stays.

ALTER TABLE impact.reported_figure
  DROP CONSTRAINT reported_figure_once_a_report,
  DROP COLUMN report_id;
DROP INDEX impact.result_report;
ALTER TABLE impact.result
  DROP CONSTRAINT result_report,
  DROP COLUMN report_id;
