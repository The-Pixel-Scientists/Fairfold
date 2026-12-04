-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0118, up: the insight publication preparation queue (ADR 0009)
-- and app_worker's right to store the job's output in app.file (B17-04).
--
-- The queue is a tenant queue with a dead-letter queue of the same kind, so
-- migration 0024's trigger holds each job to its transaction's tenant. The
-- job's payload, defined in code, holds a run's id only, and the job keeps
-- a failure as insight.publication_run.error_code, a code only.
--
-- A file app_worker adds is a job's output: the insert trigger sets
-- job_output from the role, never from the caller. An output's type is JSON
-- or plain text, which no upload may be, and an upload's type list is
-- unchanged. Only app_worker records the verdict on a job's output, and it
-- records none on an upload, so neither app_api nor app_worker can pass the
-- other's file. The worker scans its output as app_api scans an upload, then
-- records it clean with its hash and key, or refused. A run takes the clean
-- output and links it (migrations 0080 and 0112). Everything else holds as
-- migration 0041 set it: the hash never changes once set, and a link and a
-- release happen once. app_worker inserts only the columns an output needs,
-- and gains UPDATE on sha256, which the trigger lets it change only on its
-- own pending output.

SELECT pgboss.create_queue('insight.publication_prepare.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('insight.publication_prepare',
  '{"policy": "standard", "deadLetter": "insight.publication_prepare.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('insight.publication_prepare.dead', 'tenant'), ('insight.publication_prepare', 'tenant');

ALTER TABLE app.file
  ADD COLUMN job_output boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT file_content_type_check,
  ADD CONSTRAINT file_content_type_check CHECK (job_output OR content_type IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.oasis.opendocument.text',
    'application/vnd.oasis.opendocument.spreadsheet',
    'image/jpeg',
    'image/png')),
  ADD CONSTRAINT file_job_output_type
    CHECK (NOT job_output OR content_type IN ('application/json', 'text/plain'));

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
  NEW.job_output := current_user = 'app_worker';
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

GRANT INSERT (tenant_id, name, content_type, size_bytes, created_by), UPDATE (sha256)
   ON app.file TO app_worker;
