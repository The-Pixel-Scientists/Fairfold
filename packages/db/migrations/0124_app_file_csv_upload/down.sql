-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0124, down: restore migration 0118's type check on app.file.
-- The check is validated against every row, even those row-level security
-- hides from migrator, so while any CSV upload exists this refuses, changing
-- nothing, rather than delete a tenant's file. Outside development the
-- rollback is a restore from backup (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE app.file
    DROP CONSTRAINT file_content_type_check,
    ADD CONSTRAINT file_content_type_check CHECK (job_output OR content_type IN (
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.oasis.opendocument.text',
      'application/vnd.oasis.opendocument.spreadsheet',
      'image/jpeg',
      'image/png'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0124 cannot be rolled back while app.file holds a CSV upload: migration 0118''s check refuses it.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;
