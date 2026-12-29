-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0544, down: no ratings. The thresholds an organisation chose and
-- every rating set by hand are lost, and so is when a report first came in.

REVOKE SELECT (first_submitted_at) ON grants.progress_report FROM app_worker;
REVOKE UPDATE (first_submitted_at) ON grants.progress_report FROM app_api;
ALTER TABLE grants.progress_report DROP COLUMN first_submitted_at;
DROP TABLE grants.rating_by_hand;
DROP FUNCTION grants.keep_rating_by_hand();
DROP TABLE grants.rating_setting;
