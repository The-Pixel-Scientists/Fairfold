-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0486, up: a job's output may be a PDF. The board pack job makes
-- one for the member who asked, and until now this check refused to store
-- it, so every pack failed. What a person may upload does not change.

ALTER TABLE app.file
  DROP CONSTRAINT file_job_output_type,
  ADD CONSTRAINT file_job_output_type
    CHECK (NOT job_output
      OR content_type IN ('application/json', 'text/plain', 'text/csv', 'application/pdf'));
