-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0289, up: linked documents and historic files (issue 213).
--
-- A programme, an application or grant, or an organisation can carry links
-- to documents kept in another store (SharePoint, OneDrive, Google Drive or
-- any https address), each with a label. A funder may list the hosts its
-- links must be on; with none listed, any https address is taken. The API
-- checks the host; the table keeps it beside the address.
--
-- Historic files are loaded in bulk from a manifest: one row per file, with
-- the file's name and a reference to the record it belongs to (an
-- application's Fairfold id or its reference from the system it came from,
-- or an organisation's Fairfold id or registered identifier). Rows are
-- matched as they arrive, and each file is uploaded on its own and scanned
-- before it is stored, so an import of any size can stop and carry on:
-- a row is waiting until its file is stored. A stored file is linked
-- (app.link_file) and shows on its record beside the links.
--
-- grants.application.external_reference holds an application's id in the
-- system it came from, unique in the funder; history imports set it.

ALTER TABLE grants.application
  ADD COLUMN external_reference text
    CONSTRAINT application_external_reference_format
      CHECK (external_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$');
CREATE UNIQUE INDEX application_external_reference
  ON grants.application (tenant_id, external_reference) WHERE external_reference IS NOT NULL;

CREATE TABLE grants.document_host (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host text NOT NULL
    CONSTRAINT document_host_format CHECK (
      char_length(host) <= 253
      AND host ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, host),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX document_host_created_by ON grants.document_host (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.document_host');
SELECT app.deny_command('grants.document_host', 'UPDATE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.document_host
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, DELETE, INSERT (tenant_id, host, created_by) ON grants.document_host TO app_api;

CREATE TABLE grants.document_link (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  programme_id uuid,
  application_id uuid,
  organisation_id uuid,
  url text NOT NULL
    CONSTRAINT document_link_url CHECK (
      char_length(url) <= 2000 AND url ~ '^https://[^\s/?#@]+([/?#][^\s]*)?$'),
  host text NOT NULL
    CONSTRAINT document_link_host CHECK (
      char_length(host) <= 253
      AND host ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  label text NOT NULL
    CONSTRAINT document_link_label CHECK (
      char_length(label) BETWEEN 1 AND 200 AND label !~ '[\n\r\t]' AND label = btrim(label)),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT document_link_one_record
    CHECK (num_nonnulls(programme_id, application_id, organisation_id) = 1),
  FOREIGN KEY (tenant_id, programme_id) REFERENCES grants.programme (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, application_id) REFERENCES grants.application (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX document_link_programme ON grants.document_link (tenant_id, programme_id)
  WHERE programme_id IS NOT NULL;
CREATE INDEX document_link_application ON grants.document_link (tenant_id, application_id)
  WHERE application_id IS NOT NULL;
CREATE INDEX document_link_organisation ON grants.document_link (tenant_id, organisation_id)
  WHERE organisation_id IS NOT NULL;
CREATE INDEX document_link_created_by ON grants.document_link (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.document_link');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.document_link
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON grants.document_link
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');
GRANT SELECT, DELETE,
      INSERT (tenant_id, programme_id, application_id, organisation_id, url, host, label,
              created_by),
      UPDATE (organisation_id)
   ON grants.document_link TO app_api;

CREATE TABLE grants.historic_import (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL
    CONSTRAINT historic_import_title CHECK (
      char_length(title) BETWEEN 1 AND 200 AND title !~ '[\n\r\t]' AND title = btrim(title)),
  match_on text NOT NULL CONSTRAINT historic_import_match_on
    CHECK (match_on IN ('application', 'organisation')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX historic_import_created_by ON grants.historic_import (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.historic_import');
SELECT app.deny_command('grants.historic_import', 'UPDATE');
SELECT app.deny_command('grants.historic_import', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.historic_import
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, INSERT (tenant_id, title, match_on, created_by)
   ON grants.historic_import TO app_api;

CREATE TABLE grants.historic_file (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL,
  row_number integer NOT NULL CONSTRAINT historic_file_row CHECK (row_number >= 1),
  file_name text NOT NULL
    CONSTRAINT historic_file_name CHECK (
      char_length(file_name) BETWEEN 1 AND 255 AND file_name !~ '[\n\r\t/\\]'),
  reference text NOT NULL
    CONSTRAINT historic_file_reference CHECK (
      char_length(reference) BETWEEN 1 AND 200 AND reference !~ '[\n\r\t]'),
  label text
    CONSTRAINT historic_file_label CHECK (
      label IS NULL OR (char_length(label) BETWEEN 1 AND 200 AND label !~ '[\n\r\t]')),
  document_on date,
  application_id uuid,
  organisation_id uuid,
  state text NOT NULL CONSTRAINT historic_file_state
    CHECK (state IN ('unmatched', 'waiting', 'stored', 'refused')),
  file_id uuid,
  refusal text CONSTRAINT historic_file_refusal
    CHECK (refusal IS NULL OR refusal ~ '^[a-z_]{1,40}$'),
  stored_by uuid,
  stored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, import_id, row_number),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT historic_file_one_record CHECK (num_nonnulls(application_id, organisation_id) <= 1),
  CONSTRAINT historic_file_matched CHECK (
    (state = 'unmatched') = (application_id IS NULL AND organisation_id IS NULL)),
  CONSTRAINT historic_file_stored CHECK (
    (state = 'stored') = (file_id IS NOT NULL)
    AND (file_id IS NULL) = (stored_at IS NULL)
    AND (stored_at IS NULL) = (stored_by IS NULL)),
  CONSTRAINT historic_file_refused CHECK ((state = 'refused') = (refusal IS NOT NULL)),
  FOREIGN KEY (tenant_id, import_id) REFERENCES grants.historic_import (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id) REFERENCES grants.application (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, organisation_id) REFERENCES party.organisation (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, stored_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX historic_file_waiting ON grants.historic_file (tenant_id, import_id, row_number)
  WHERE state = 'waiting';
CREATE INDEX historic_file_application ON grants.historic_file (tenant_id, application_id)
  WHERE application_id IS NOT NULL;
CREATE INDEX historic_file_organisation ON grants.historic_file (tenant_id, organisation_id)
  WHERE organisation_id IS NOT NULL;
CREATE INDEX historic_file_stored_by ON grants.historic_file (tenant_id, stored_by)
  WHERE stored_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.historic_file');
SELECT app.deny_command('grants.historic_file', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.historic_file
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF organisation_id
  ON grants.historic_file
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('organisation_id');

-- A stored file is linked, so the retention sweep keeps it; a file is
-- stored once and never swapped.
CREATE FUNCTION grants.link_historic_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.file_id IS NOT NULL AND NEW.file_id IS DISTINCT FROM OLD.file_id THEN
    RAISE EXCEPTION 'A historic file, once stored, stays as stored.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.file_id IS NOT NULL AND OLD.file_id IS NULL THEN
    PERFORM app.link_file(NEW.file_id);
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER link_historic_file BEFORE UPDATE OF file_id ON grants.historic_file
  FOR EACH ROW EXECUTE FUNCTION grants.link_historic_file();

GRANT SELECT,
      INSERT (tenant_id, import_id, row_number, file_name, reference, label, document_on,
              application_id, organisation_id, state),
      UPDATE (organisation_id, state, file_id, refusal, stored_by, stored_at)
   ON grants.historic_file TO app_api;
GRANT UPDATE (external_reference) ON grants.application TO app_api;
-- Subject access, run as app_worker, reads it with the rest of the application.
GRANT SELECT (external_reference) ON grants.application TO app_worker;
