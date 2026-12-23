-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0432, up: a result and a reported figure name the progress
-- report they came from (#397). A figure from a report's own question is
-- made when the grantee sends the report, one for each indicator the report
-- asks for, and a result keeps the report of the figure it was accepted
-- from. Staff recording a grantee's figure by hand may name the report too.
--
-- The report is named by id alone, as the application is (migrations 0150
-- and 0217): it belongs to grants, whose server checks it. Like the
-- application, it is set when the row is made and never changes.

ALTER TABLE impact.result
  ADD COLUMN report_id uuid,
  ADD CONSTRAINT result_report CHECK (report_id IS NULL OR application_id IS NOT NULL);
CREATE INDEX result_report ON impact.result (tenant_id, report_id) WHERE report_id IS NOT NULL;
GRANT INSERT (report_id) ON impact.result TO app_api;

ALTER TABLE impact.reported_figure
  ADD COLUMN report_id uuid,
  ADD CONSTRAINT reported_figure_once_a_report UNIQUE (tenant_id, report_id, indicator_id);
GRANT INSERT (report_id) ON impact.reported_figure TO app_api;
