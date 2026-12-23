-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0430, up: files of up to 100 MiB, sent in parts (#146, ADR 0065).
--
-- A file over 10 MiB does not fit in one request. It is sent a part at a
-- time to quarantine/ in the object store, where nothing is ever served
-- from, and the worker scans it there and copies it to clean/ once it
-- passes. app.file_upload holds what is on its way: one row beside the
-- pending app.file row, with its parts, and which have arrived, in
-- app.file_upload_part. Only a clean file can be linked or sent, as before,
-- and for these files only app_worker can say one is clean.
--
-- An upload nobody finishes, or finishes and never attaches, goes a day
-- after it began: app.delete_swept_file() takes those too.

ALTER TABLE app.file DROP CONSTRAINT file_size_bytes_check;
ALTER TABLE app.file ADD CONSTRAINT file_size_bytes_check
  CHECK (size_bytes BETWEEN 1 AND 104857600);

CREATE TABLE app.file_upload (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  -- The file's own id.
  id uuid PRIMARY KEY,
  created_by uuid NOT NULL,
  -- What the file is for, in the owning module's words and ids, such as a
  -- question on an application: an upload is attached only where it began.
  target text NOT NULL CHECK (char_length(target) BETWEEN 1 AND 200),
  -- The store's own name for the upload while its parts arrive.
  storage_upload_id text NOT NULL CHECK (char_length(storage_upload_id) BETWEEN 1 AND 1024),
  part_bytes integer NOT NULL CHECK (part_bytes BETWEEN 5242880 AND 10485760),
  parts smallint NOT NULL CHECK (parts BETWEEN 1 AND 100),
  finished_at timestamptz,
  -- Why a finished upload was not taken; the file's own state says it was not.
  refusal text CHECK (refusal IN
    ('type_not_allowed', 'wrong_extension', 'infected', 'not_checked', 'cancelled', 'abandoned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, id) REFERENCES app.file (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX file_upload_creator ON app.file_upload (tenant_id, created_by);
SELECT app.enable_tenant_rls('app.file_upload');
CREATE TRIGGER set_created_at BEFORE INSERT ON app.file_upload
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.file_upload
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON app.file_upload AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);

CREATE TABLE app.file_upload_part (
  tenant_id uuid NOT NULL REFERENCES app.tenant (id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL,
  part smallint NOT NULL CHECK (part BETWEEN 1 AND 100),
  -- The store's receipt for the part, handed back to put the parts together. Null until it arrives.
  etag text CHECK (char_length(etag) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (file_id, part),
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file_upload (tenant_id, id)
    ON DELETE CASCADE
);
CREATE INDEX file_upload_part_upload ON app.file_upload_part (tenant_id, file_id);
SELECT app.enable_tenant_rls('app.file_upload_part');
CREATE TRIGGER set_created_at BEFORE INSERT ON app.file_upload_part
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.file_upload_part
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE POLICY deny_delete ON app.file_upload_part AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);

GRANT SELECT,
      INSERT (tenant_id, id, created_by, target, storage_upload_id, part_bytes, parts),
      UPDATE (finished_at, refusal)
   ON app.file_upload TO app_api;
GRANT SELECT, INSERT (tenant_id, file_id, part), UPDATE (etag)
   ON app.file_upload_part TO app_api;
GRANT SELECT, UPDATE (refusal) ON app.file_upload TO app_worker;
-- app.record_file_scan() below looks a pending file up as whoever judges it.
GRANT SELECT ON app.file_upload TO app_mail_log;
-- So does the function that copies a shared document, which only passes the row it has just made.
GRANT SELECT (tenant_id, id) ON app.file_upload TO owner_passport_copy_shared_file;

-- A finished upload changes no more, but for its one refusal.
CREATE FUNCTION app.check_file_upload()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.created_by, NEW.target, NEW.storage_upload_id,
      NEW.part_bytes, NEW.parts, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.created_by, OLD.target, OLD.storage_upload_id,
      OLD.part_bytes, OLD.parts, OLD.created_at)
     OR (NEW.finished_at IS DISTINCT FROM OLD.finished_at
         AND (OLD.finished_at IS NOT NULL OR OLD.refusal IS NOT NULL))
     OR (NEW.refusal IS DISTINCT FROM OLD.refusal AND OLD.refusal IS NOT NULL) THEN
    RAISE EXCEPTION 'Upload % is finished once and refused once.', OLD.id
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.finished_at IS DISTINCT FROM OLD.finished_at THEN
    NEW.finished_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_file_upload BEFORE UPDATE ON app.file_upload
  FOR EACH ROW EXECUTE FUNCTION app.check_file_upload();

-- As migration 0118, with files sent in parts judged by app_worker alone.
CREATE OR REPLACE FUNCTION app.record_file_scan()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  change CONSTANT text[] := ARRAY[OLD.scan_state, NEW.scan_state];
  in_parts boolean := false;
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
      -- A verdict on a pending file: app_worker's on a job's output or a file
      -- sent in parts, any other role's on an upload it took whole. Another
      -- role may only give up on a file sent in parts, never pass it.
      IF OLD.scan_state = 'pending' THEN
        in_parts := EXISTS (SELECT FROM app.file_upload u
                             WHERE u.tenant_id = OLD.tenant_id AND u.id = OLD.id);
      END IF;
      IF NOT (
           (OLD.scan_state = 'pending' AND NEW.scan_state <> 'withheld'
            AND CASE WHEN current_user = 'app_worker' THEN OLD.job_output OR in_parts
                     ELSE NOT OLD.job_output AND (NOT in_parts OR NEW.scan_state = 'error') END)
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

-- As migration 0042, and a clean file sent in parts that nothing linked in a day.
DROP POLICY sweep_delete ON app.file;
CREATE POLICY sweep_delete ON app.file AS RESTRICTIVE FOR DELETE
  TO owner_app_delete_swept_file
  USING (released_at IS NOT NULL
         OR (scan_state IN ('infected', 'error') AND linked_at IS NULL
             AND scanned_at < now() - interval '1 year')
         OR (scan_state = 'clean' AND linked_at IS NULL
             AND EXISTS (SELECT FROM app.file_upload u
                          WHERE u.tenant_id = file.tenant_id AND u.id = file.id
                            AND u.created_at < now() - interval '1 day')));
GRANT SELECT (tenant_id, id, created_at) ON app.file_upload TO owner_app_delete_swept_file;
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
              AND f.scanned_at < pg_catalog.now() - interval '12 months')
          OR (f.scan_state = 'clean' AND f.linked_at IS NULL
              AND EXISTS (SELECT FROM app.file_upload u
                           WHERE u.tenant_id = f.tenant_id AND u.id = f.id
                             AND u.created_at < pg_catalog.now() - interval '1 day')));
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN deleted = 1;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_delete_swept_file;

SELECT pgboss.create_queue('platform.upload_scan.dead', '{"policy": "standard"}');
-- A scanner that is restarting or loading its signatures is back in minutes:
-- eight more tries, from 30 seconds apart to 10 minutes, cover about an hour.
SELECT pgboss.create_queue('platform.upload_scan',
  '{"policy": "exclusive", "deadLetter": "platform.upload_scan.dead",
    "retryLimit": 8, "retryDelay": 30, "retryBackoff": true, "retryDelayMax": 600}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('platform.upload_scan.dead', 'tenant'), ('platform.upload_scan', 'tenant');
