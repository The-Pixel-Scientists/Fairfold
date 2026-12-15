-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0292, up: loading grants history from another system (#215).
--
-- A funder brings years of applications, decisions and payments as CSV
-- files, one record type a file. An import keeps the mapping of the file's
-- columns to Fairfold's fields, so the next file can use it again. Each row
-- is checked before anything loads (the dry run) and every problem is kept
-- by its row number; a row that loads keeps the record it became. Rows are
-- checked and loaded a page at a time, so a file of any length stops and
-- carries on, and a row already loaded is never loaded twice.
--
-- No row's values are kept here: the file stays with the person loading it,
-- and only the row's number, its source reference, its problems' codes and
-- what it became are stored.
--
-- A historic application is a real application, loaded as submitted (or
-- withdrawn) on a legacy form version of its round: a read-only version made
-- from the file's answer columns, which nobody applies on and nobody edits.
-- Its source id is the application's external reference. Its decision, if it
-- had one, is recorded and released on the day the file gives. A historic
-- payment is kept beside the application, apart from Fairfold's own payment
-- requests, since it was paid by another system.

-- Legacy form versions.
ALTER TABLE grants.form_version
  DROP CONSTRAINT form_version_status_check,
  ADD CONSTRAINT form_version_status_check CHECK (status IN ('draft', 'published', 'legacy'));
-- The API may insert a legacy version. It still cannot insert a published
-- one: form_version_published needs published_at and published_by, which it
-- cannot insert, and its update policy reaches drafts alone, so a legacy
-- version is never edited.
GRANT INSERT (status) ON grants.form_version TO app_api;

CREATE OR REPLACE FUNCTION grants.check_application_form()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM FROM grants.form_version f
    WHERE f.tenant_id = NEW.tenant_id AND f.round_id = NEW.round_id
      AND f.id = NEW.form_version_id
      AND f.status = CASE NEW.submission_route WHEN 'imported' THEN 'legacy' ELSE 'published' END;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An application pins a published form version, or a legacy one if loaded from history.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NULL;
END
$function$;

-- Historic applications.
ALTER TABLE grants.application
  DROP CONSTRAINT application_submission_route,
  ADD CONSTRAINT application_submission_route
    CHECK (submission_route IN ('portal', 'assisted', 'imported')),
  ADD CONSTRAINT application_imported CHECK (
    submission_route <> 'imported' OR (status <> 'draft' AND external_reference IS NOT NULL));
GRANT INSERT (status, submitted_at, withdrawn_at, stage_id, submission_route, external_reference,
               answers)
  ON grants.application TO app_api;

-- Through the API, only a historic application is created past its draft,
-- with the times it had; an application made in Fairfold starts as a draft as
-- it always did. Seeds and migrations, as the migrator, are not checked.
CREATE FUNCTION grants.check_application_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user = 'app_api' AND NEW.submission_route <> 'imported'
     AND (NEW.status <> 'draft' OR NEW.submitted_at IS NOT NULL OR NEW.withdrawn_at IS NOT NULL
          OR NEW.stage_id IS NOT NULL OR NEW.answers <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'An application starts as a draft unless it is loaded from history.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_application_insert BEFORE INSERT ON grants.application
  FOR EACH ROW EXECUTE FUNCTION grants.check_application_insert();

-- A route never becomes or stops being 'imported'.
CREATE OR REPLACE FUNCTION grants.keep_application_route()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (OLD.status <> 'draft' OR 'imported' IN (OLD.submission_route, NEW.submission_route))
     AND (NEW.submission_route, NEW.submitted_by) IS DISTINCT FROM
         (OLD.submission_route, OLD.submitted_by) THEN
    RAISE EXCEPTION 'The submission route of a submitted application never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.submission_route = 'imported'
     AND NEW.external_reference IS DISTINCT FROM OLD.external_reference THEN
    RAISE EXCEPTION 'An application loaded from history keeps its source reference.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- Through the API, only a historic decision keeps the day it was made and is
-- released as it was.
GRANT INSERT (recorded_at, released_at, released_by) ON grants.decision TO app_api;
CREATE FUNCTION grants.check_decision_insert()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user = 'app_api'
     AND (NEW.recorded_at IS DISTINCT FROM pg_catalog.now() OR NEW.released_at IS NOT NULL
          OR NEW.released_by IS NOT NULL) THEN
    PERFORM FROM grants.application a
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.application_id
        AND a.submission_route = 'imported';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Only a decision loaded from history keeps its own dates.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.released_at IS NOT NULL AND NEW.released_at < NEW.recorded_at THEN
      RAISE EXCEPTION 'A decision is released after it is recorded.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_decision_insert BEFORE INSERT ON grants.decision
  FOR EACH ROW EXECUTE FUNCTION grants.check_decision_insert();

-- An import: one file's worth of one record type, and its mapping.
CREATE TABLE grants.history_import (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL
    CONSTRAINT history_import_title CHECK (
      char_length(title) BETWEEN 1 AND 200 AND title !~ '[\n\r\t]' AND title = btrim(title)),
  kind text NOT NULL CONSTRAINT history_import_kind CHECK (kind IN ('applications', 'payments')),
  programme_id uuid,
  mapping jsonb NOT NULL
    CONSTRAINT history_import_mapping CHECK (
      jsonb_typeof(mapping) = 'object' AND octet_length(mapping::text) <= 65536),
  row_count integer NOT NULL CONSTRAINT history_import_row_count CHECK (row_count >= 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT history_import_programme CHECK ((kind = 'applications') = (programme_id IS NOT NULL)),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, programme_id) REFERENCES grants.programme (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX history_import_programme ON grants.history_import (tenant_id, programme_id)
  WHERE programme_id IS NOT NULL;
CREATE INDEX history_import_created_by ON grants.history_import (tenant_id, created_by);
CREATE INDEX history_import_updated_by ON grants.history_import (tenant_id, updated_by);
SELECT app.enable_tenant_rls('grants.history_import');
SELECT app.deny_command('grants.history_import', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.history_import
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON grants.history_import
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
GRANT SELECT, INSERT (tenant_id, title, kind, programme_id, mapping, row_count, created_by,
                      updated_by),
  UPDATE (mapping, row_count, updated_by)
  ON grants.history_import TO app_api;

-- A legacy form version per import and round, so answers keep their columns.
CREATE TABLE grants.history_form (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL,
  round_id uuid NOT NULL,
  form_version_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, import_id, round_id),
  UNIQUE (tenant_id, form_version_id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES grants.history_import (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, round_id, form_version_id)
    REFERENCES grants.form_version (tenant_id, round_id, id) ON DELETE RESTRICT
);
CREATE INDEX history_form_round ON grants.history_form (tenant_id, round_id, form_version_id);
SELECT app.enable_tenant_rls('grants.history_form');
SELECT app.deny_command('grants.history_form', 'UPDATE');
SELECT app.deny_command('grants.history_form', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.history_form
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, INSERT (tenant_id, import_id, round_id, form_version_id)
  ON grants.history_form TO app_api;

-- A payment another system made, against a historic or Fairfold application.
CREATE TABLE grants.history_payment (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL,
  application_id uuid NOT NULL,
  reference text NOT NULL
    CONSTRAINT history_payment_reference CHECK (reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$'),
  paid_on date NOT NULL,
  amount_minor bigint NOT NULL
    CONSTRAINT history_payment_amount CHECK (amount_minor BETWEEN 1 AND 100000000000),
  currency text NOT NULL CONSTRAINT history_payment_currency CHECK (currency ~ '^[A-Z]{3}$'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, reference),
  FOREIGN KEY (tenant_id, import_id) REFERENCES grants.history_import (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id) REFERENCES grants.application (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX history_payment_import ON grants.history_payment (tenant_id, import_id);
CREATE INDEX history_payment_application ON grants.history_payment (tenant_id, application_id);
CREATE INDEX history_payment_created_by ON grants.history_payment (tenant_id, created_by);
SELECT app.enable_tenant_rls('grants.history_payment');
SELECT app.deny_command('grants.history_payment', 'UPDATE');
SELECT app.deny_command('grants.history_payment', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.history_payment
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
GRANT SELECT, INSERT (tenant_id, import_id, application_id, reference, paid_on, amount_minor,
                      currency, created_by)
  ON grants.history_payment TO app_api;

-- What each row of a file came to: ready, its problems, or what it loaded as.
CREATE TABLE grants.history_row (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL,
  row_number integer NOT NULL CONSTRAINT history_row_number CHECK (row_number >= 1),
  reference text
    CONSTRAINT history_row_reference CHECK (
      reference IS NULL OR (char_length(reference) BETWEEN 1 AND 200 AND reference !~ '[\n\r\t]')),
  state text NOT NULL CONSTRAINT history_row_state CHECK (state IN ('ready', 'problem', 'loaded')),
  problems jsonb NOT NULL DEFAULT '[]'
    CONSTRAINT history_row_problems CHECK (
      jsonb_typeof(problems) = 'array' AND jsonb_array_length(problems) <= 40),
  application_id uuid,
  payment_id uuid,
  checked_at timestamptz NOT NULL DEFAULT now(),
  loaded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, import_id, row_number),
  CONSTRAINT history_row_problem CHECK ((state = 'problem') = (jsonb_array_length(problems) > 0)),
  CONSTRAINT history_row_loaded CHECK (
    (state = 'loaded') = (loaded_at IS NOT NULL)
    AND (state = 'loaded') = (num_nonnulls(application_id, payment_id) = 1)),
  FOREIGN KEY (tenant_id, import_id) REFERENCES grants.history_import (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, application_id) REFERENCES grants.application (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, payment_id) REFERENCES grants.history_payment (tenant_id, id)
    ON DELETE CASCADE
);
CREATE INDEX history_row_state ON grants.history_row (tenant_id, import_id, state, row_number);
CREATE INDEX history_row_application ON grants.history_row (tenant_id, application_id)
  WHERE application_id IS NOT NULL;
CREATE INDEX history_row_payment ON grants.history_row (tenant_id, payment_id)
  WHERE payment_id IS NOT NULL;
SELECT app.enable_tenant_rls('grants.history_row');
SELECT app.deny_command('grants.history_row', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.history_row
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();

-- A loaded row never changes again.
CREATE FUNCTION grants.keep_loaded_history_row()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.state = 'loaded' THEN
    RAISE EXCEPTION 'A row loaded from history never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.import_id, NEW.row_number) IS DISTINCT FROM (OLD.import_id, OLD.row_number) THEN
    RAISE EXCEPTION 'A history row keeps its import and number.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_loaded_history_row BEFORE UPDATE ON grants.history_row
  FOR EACH ROW EXECUTE FUNCTION grants.keep_loaded_history_row();
GRANT SELECT,
  INSERT (tenant_id, import_id, row_number, reference, state, problems, application_id,
          payment_id, checked_at, loaded_at),
  UPDATE (reference, state, problems, application_id, payment_id, checked_at, loaded_at)
  ON grants.history_row TO app_api;
