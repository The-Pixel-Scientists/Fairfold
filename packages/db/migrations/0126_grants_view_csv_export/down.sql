-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0126, down: take back the worker's reads, and restore migration
-- 0118's output types and migration 0029's failure codes. The checks are
-- validated against every row, even those row-level security hides from
-- migrator, so while any CSV output or `requester_cannot_read` failure
-- exists this refuses, changing nothing, rather than delete a tenant's file
-- or rewrite its request.
-- Outside development the rollback is a restore from backup (ADR 0003).

REVOKE SELECT (round_id, status) ON grants.form_version FROM app_worker;
REVOKE SELECT (tenant_id, id, name) ON grants.stage FROM app_worker;

DO $refuse$
BEGIN
  ALTER TABLE app.file
    DROP CONSTRAINT file_job_output_type,
    ADD CONSTRAINT file_job_output_type
      CHECK (NOT job_output OR content_type IN ('application/json', 'text/plain'));
  ALTER TABLE app.job_request
    DROP CONSTRAINT job_request_failure_code_check,
    ADD CONSTRAINT job_request_failure_code_check CHECK (failure_code IN (
      'invalid_payload', 'precondition_failed', 'not_found', 'internal'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0126 cannot be rolled back while app.file holds a CSV made by a job or a job request failed with requester_cannot_read: the earlier checks refuse them.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
