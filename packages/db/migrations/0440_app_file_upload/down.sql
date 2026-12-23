-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0440, down: no files sent in parts. A file over 10 MiB cannot be
-- kept without the size it needs, so the rollback stops while there is one,
-- and while a scan is waiting. Stop the worker and the API first.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.upload_scan', 'platform.upload_scan.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The upload scan queue holds jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

-- FORCE would hide every tenant's rows from the migrator, and with them the reason to stop.
ALTER TABLE app.file NO FORCE ROW LEVEL SECURITY;
DO $check$
BEGIN
  IF EXISTS (SELECT FROM app.file WHERE size_bytes > 10485760) THEN
    RAISE EXCEPTION 'There are files over 10 MiB. Remove them before this rollback.';
  END IF;
END
$check$;
ALTER TABLE app.file FORCE ROW LEVEL SECURITY;

DELETE FROM app.job_queue WHERE name IN ('platform.upload_scan', 'platform.upload_scan.dead');
SELECT pgboss.delete_queue('platform.upload_scan');
SELECT pgboss.delete_queue('platform.upload_scan.dead');

CREATE OR REPLACE FUNCTION app.record_file_scan()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  change CONSTANT text[] := ARRAY[OLD.scan_state, NEW.scan_state];
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.content_type, NEW.size_bytes, NEW.created_by, NEW.created_at,
      NEW.job_output)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.content_type, OLD.size_bytes, OLD.created_by, OLD.created_at,
      OLD.job_output)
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
      -- A verdict on a pending file: app_worker's on a job's output only,
      -- any other role's on an upload only.
      IF NOT (
           (OLD.scan_state = 'pending' AND NEW.scan_state <> 'withheld'
            AND OLD.job_output = (current_user = 'app_worker'))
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

DROP POLICY sweep_delete ON app.file;
CREATE POLICY sweep_delete ON app.file AS RESTRICTIVE FOR DELETE
  TO owner_app_delete_swept_file
  USING (released_at IS NOT NULL
         OR (scan_state IN ('infected', 'error') AND linked_at IS NULL
             AND scanned_at < now() - interval '1 year'));
GRANT CREATE ON SCHEMA app TO owner_app_delete_swept_file;
SET LOCAL ROLE owner_app_delete_swept_file;
CREATE OR REPLACE FUNCTION app.delete_swept_file(file_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  sweep_tenant CONSTANT uuid := app.current_tenant_id();
  deleted integer;
BEGIN
  IF sweep_tenant IS NULL THEN
    RAISE EXCEPTION 'The file sweep needs a tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  DELETE FROM app.file f
   WHERE f.tenant_id = sweep_tenant AND f.id = delete_swept_file.file_id
     AND (f.released_at IS NOT NULL
          OR (f.scan_state IN ('infected', 'error') AND f.linked_at IS NULL
              AND f.scanned_at < pg_catalog.now() - interval '12 months'));
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN deleted = 1;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_delete_swept_file;

DROP TABLE app.file_upload_part;
DROP TABLE app.file_upload;
DROP FUNCTION app.check_file_upload();

ALTER TABLE app.file DROP CONSTRAINT file_size_bytes_check;
ALTER TABLE app.file ADD CONSTRAINT file_size_bytes_check
  CHECK (size_bytes BETWEEN 1 AND 10485760);
