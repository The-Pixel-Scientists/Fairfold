-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0430, up: the period a progress report covers (#397), which a
-- figure given in the report is for. Staff may set it when they schedule the
-- report, both days or neither; without one the server works it out from the
-- report before it. A scheduled report's period never changes.

ALTER TABLE grants.progress_report
  ADD COLUMN covers_from date,
  ADD COLUMN covers_to date,
  ADD CONSTRAINT progress_report_covers
    CHECK (num_nulls(covers_from, covers_to) IN (0, 2)
           AND (covers_from IS NULL OR covers_from <= covers_to));
GRANT INSERT (covers_from, covers_to) ON grants.progress_report TO app_api;
-- The export of what is held about a person reads the period with the report.
GRANT SELECT (covers_from, covers_to) ON grants.progress_report TO app_worker;
