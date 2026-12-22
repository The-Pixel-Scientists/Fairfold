-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0435, down: a progress report holds no period of its own.

ALTER TABLE grants.progress_report
  DROP CONSTRAINT progress_report_covers,
  DROP COLUMN covers_to,
  DROP COLUMN covers_from;
