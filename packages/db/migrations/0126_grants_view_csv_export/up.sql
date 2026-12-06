-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0126, up: the saved view CSV export job (S12-49) runs as
-- app_worker and makes a CSV file for the member who asked.
--
-- - A job's output may now be a CSV file as well as JSON or plain text, so
--   the export downloads as text/csv. Uploads keep migration 0124's types.
-- - The worker reads a stage's name, which the export's Stage column shows,
--   and a form version's round and status, which the saved view check uses
--   to find the questions a column may show. SELECT only, on those columns:
--   row-level security keeps every read to the job's tenant.
-- - A request may fail with `requester_cannot_read`: the export's requester
--   no longer holds the permission to read applications when the job runs
--   (S12-49), which the console explains in its own words.

ALTER TABLE app.file
  DROP CONSTRAINT file_job_output_type,
  ADD CONSTRAINT file_job_output_type
    CHECK (NOT job_output OR content_type IN ('application/json', 'text/plain', 'text/csv'));

GRANT SELECT (tenant_id, id, name) ON grants.stage TO app_worker;
GRANT SELECT (round_id, status) ON grants.form_version TO app_worker;

ALTER TABLE app.job_request
  DROP CONSTRAINT job_request_failure_code_check,
  ADD CONSTRAINT job_request_failure_code_check CHECK (failure_code IN (
    'invalid_payload', 'precondition_failed', 'not_found', 'internal', 'requester_cannot_read'));
