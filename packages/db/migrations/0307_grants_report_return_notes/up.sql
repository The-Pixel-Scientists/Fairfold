-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0307: what to change in each section of a progress report sent
-- back (#185). The reason still goes to the grantee as a message; the notes
-- on each section of the report's form are kept on the report, so the portal
-- shows each one beside the section it is about while the grantee changes it.
-- Sending the report back again replaces them; they are kept once it is sent,
-- as a record of what was asked.

ALTER TABLE grants.progress_report
  ADD COLUMN return_notes jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT progress_report_return_notes CHECK (
      jsonb_typeof(return_notes) = 'array' AND jsonb_array_length(return_notes) <= 50);

GRANT UPDATE (return_notes) ON grants.progress_report TO app_api;
-- The subject access export reads them with the rest of the report.
GRANT SELECT (return_notes) ON grants.progress_report TO app_worker;
