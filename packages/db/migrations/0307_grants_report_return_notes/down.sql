-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0307, down: no notes on the sections of a report sent back. The
-- notes are lost; the reason each report went back stays in its message.

REVOKE UPDATE (return_notes) ON grants.progress_report FROM app_api;
ALTER TABLE grants.progress_report DROP COLUMN return_notes;
