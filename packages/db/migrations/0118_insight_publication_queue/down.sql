-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0118, down: remove the insight publication preparation queue
-- and app_worker's right to store a job's output, restoring migration
-- 0041's file triggers. Waiting jobs would be lost with their queues, and a
-- job's output cannot be told from an upload once job_output goes, so this
-- refuses, before it changes anything, while any job waits or any file is a
-- job's output, even one that row-level security hides from migrator.
-- Outside development the rollback is a restore from backup (ADR 0003).

DO $jobs$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('insight.publication_prepare', 'insight.publication_prepare.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The insight publication queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$jobs$;

DO $refuse$
BEGIN
  ALTER TABLE app.file ADD CONSTRAINT rollback_no_job_output CHECK (NOT job_output);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0118 cannot be rolled back while app.file holds a job''s output: it would pass as an upload.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE INSERT (tenant_id, name, content_type, size_bytes, created_by), UPDATE (sha256)
    ON app.file FROM app_worker;

CREATE OR REPLACE FUNCTION app.start_file_scan()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  NEW.scan_state := 'pending';
  NEW.scanned_at := NULL;
  NEW.sha256 := NULL;
  NEW.storage_key := NULL;
  NEW.scan_version := NULL;
  NEW.linked_at := NULL;
  NEW.released_at := NULL;
  NEW.erased_at := NULL;
  NEW.created_at := pg_catalog.now();
  NEW.updated_at := NEW.created_at;
  NEW.updated_by := NEW.created_by;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION app.record_file_scan()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  change CONSTANT text[] := ARRAY[OLD.scan_state, NEW.scan_state];
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.content_type, NEW.size_bytes, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.content_type, OLD.size_bytes, OLD.created_by, OLD.created_at)
     OR (NEW.name IS DISTINCT FROM OLD.name AND OLD.erased_at IS NULL AND NEW.erased_at IS NULL)
  THEN
    RAISE EXCEPTION 'Only the scan, link and erasure columns of file % can change.', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.erased_at IS NOT NULL OR NEW.erased_at IS NOT NULL THEN
    -- Erased, or being erased: only the erasure time, then only the
    -- release time once, may be set.
    IF (NEW.name, NEW.sha256, NEW.storage_key, NEW.scan_state, NEW.scanned_at,
        NEW.scan_version, NEW.linked_at, NEW.erased_at)
       IS DISTINCT FROM
       (OLD.name, OLD.sha256, OLD.storage_key, OLD.scan_state, OLD.scanned_at,
        OLD.scan_version, OLD.linked_at, COALESCE(OLD.erased_at, NEW.erased_at))
       OR (NEW.released_at IS DISTINCT FROM OLD.released_at
           AND (OLD.released_at IS NOT NULL OR OLD.erased_at IS NULL)) THEN
      RAISE EXCEPTION 'File % is erased: only its release time can be set, once.', OLD.id
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF OLD.erased_at IS NULL THEN
      NEW.erased_at := pg_catalog.now();
      NEW.name := 'Erased file';
      NEW.sha256 := NULL;
      NEW.storage_key := NULL;
      IF OLD.scan_state = 'withheld' THEN
        NEW.scan_state := 'infected';
      END IF;
    END IF;
  ELSE
    IF (NEW.scan_state, NEW.sha256, NEW.storage_key, NEW.scan_version)
       IS DISTINCT FROM (OLD.scan_state, OLD.sha256, OLD.storage_key, OLD.scan_version) THEN
      IF NOT (
           (OLD.scan_state = 'pending' AND NEW.scan_state <> 'withheld'
            AND current_user <> 'app_worker')
           OR (change = ARRAY['clean', 'clean'] AND current_user <> 'app_worker')
           OR (change = ARRAY['clean', 'withheld'] AND current_user <> 'app_worker')
           OR change = ARRAY['withheld', 'withheld']
           OR (change = ARRAY['withheld', 'clean'] AND current_user = 'app_worker')
           OR (change = ARRAY['withheld', 'infected'] AND current_user <> 'app_worker'))
         OR (OLD.scan_state <> 'pending' AND NEW.scan_state <> 'infected'
             AND NEW.sha256 IS DISTINCT FROM OLD.sha256) THEN
        RAISE EXCEPTION 'File % cannot change from % to % here.', OLD.id, OLD.scan_state,
          NEW.scan_state
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      NEW.scanned_at := CASE
        WHEN NEW.scan_state = 'pending' THEN NULL
        WHEN change = ARRAY['withheld', 'infected'] THEN OLD.scanned_at
        ELSE pg_catalog.now()
      END;
    ELSE
      NEW.scanned_at := OLD.scanned_at;
    END IF;
    IF NEW.linked_at IS DISTINCT FROM OLD.linked_at THEN
      IF OLD.linked_at IS NOT NULL OR NEW.linked_at IS NULL OR OLD.scan_state <> 'clean' THEN
        RAISE EXCEPTION 'File % is linked once, and only while clean.', OLD.id
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
      NEW.linked_at := pg_catalog.now();
    END IF;
    IF NEW.released_at IS DISTINCT FROM OLD.released_at
       AND (OLD.released_at IS NOT NULL OR NEW.released_at IS NULL) THEN
      RAISE EXCEPTION 'File % is released once.', OLD.id
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
  END IF;

  IF (NEW.linked_at, NEW.released_at) IS DISTINCT FROM (OLD.linked_at, OLD.released_at) THEN
    -- Only through app.link_file() and app.release_file(), from a join
    -- table's trigger.
    IF pg_catalog.pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'File % is linked and released only by a link''s triggers.', OLD.id
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.released_at IS DISTINCT FROM OLD.released_at THEN
      NEW.released_at := pg_catalog.now();
      NEW.linked_at := COALESCE(NEW.linked_at, OLD.created_at);
    END IF;
  END IF;
  NEW.updated_at := pg_catalog.now();
  IF current_user <> 'app_api' THEN
    NEW.updated_by := NULL;
  END IF;
  RETURN NEW;
END
$function$;

ALTER TABLE app.file
  DROP CONSTRAINT rollback_no_job_output,
  DROP CONSTRAINT file_job_output_type,
  DROP CONSTRAINT file_content_type_check,
  DROP COLUMN job_output,
  ADD CONSTRAINT file_content_type_check CHECK (content_type IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.oasis.opendocument.text',
    'application/vnd.oasis.opendocument.spreadsheet',
    'image/jpeg',
    'image/png'));

DELETE FROM app.job_queue
 WHERE name IN ('insight.publication_prepare', 'insight.publication_prepare.dead');
SELECT pgboss.delete_queue('insight.publication_prepare');
SELECT pgboss.delete_queue('insight.publication_prepare.dead');
