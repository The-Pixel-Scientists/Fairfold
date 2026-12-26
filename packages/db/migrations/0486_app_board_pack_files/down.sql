-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0486, down: restore migration 0126's output types. The check is
-- validated against every row, even those row-level security hides from
-- migrator, so while a board pack is kept this refuses, changing nothing,
-- rather than delete it.
-- Outside development the rollback is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE app.file
    DROP CONSTRAINT file_job_output_type,
    ADD CONSTRAINT file_job_output_type
      CHECK (NOT job_output OR content_type IN ('application/json', 'text/plain', 'text/csv'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0486 cannot be rolled back while app.file holds a PDF made by a job: the earlier check refuses it.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
