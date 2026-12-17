-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0288, up: the question bank (issue 196).
--
-- A funder saves questions once and adds them to any application, progress
-- report or survey form, so answers can be compared across programmes. A
-- form gets a copy that names the row here (`bankQuestion` in its
-- definition); the copy is the form's own.
--
-- `question` is a form question as packages/domain/src/forms/definition.ts
-- shapes it, without conditions; the API checks it before it is stored.
-- `question_type` copies its type so the database can keep it fixed: the
-- type and options never change once saved, only the wording, hint and
-- topic, and each change counts a new version. A row is retired, never
-- deleted, because forms keep naming it.
--
-- Questions hold no answers and name no one, so nothing here is personal.

CREATE TABLE app.question_bank (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question jsonb NOT NULL
    CONSTRAINT question_bank_question_object CHECK (
      jsonb_typeof(question) = 'object'
      AND question ->> 'type' = question_type
      AND question ->> 'type' <> 'content'
      AND octet_length(question::text) <= 65536),
  question_type text NOT NULL
    CONSTRAINT question_bank_question_type CHECK (question_type ~ '^[a-z_]{1,32}$'),
  label text NOT NULL
    CONSTRAINT question_bank_label CHECK (label = question ->> 'label'),
  topic text
    CONSTRAINT question_bank_topic CHECK (topic IS NULL OR length(topic) BETWEEN 1 AND 80),
  version integer NOT NULL DEFAULT 1
    CONSTRAINT question_bank_version CHECK (version >= 1),
  retired_at timestamptz,
  retired_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  CONSTRAINT question_bank_retired CHECK ((retired_at IS NULL) = (retired_by IS NULL)),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id) REFERENCES app.tenant (id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, updated_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, retired_by) REFERENCES app.membership (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('app.question_bank');
-- Forms keep naming a banked question, so no app role deletes one.
DROP POLICY tenant_delete ON app.question_bank;
CREATE POLICY deny_delete ON app.question_bank AS RESTRICTIVE FOR DELETE
  TO app_api, app_worker, app_queue, app_auth USING (false);
CREATE INDEX question_bank_label ON app.question_bank (tenant_id, lower(label));
CREATE INDEX question_bank_created_by ON app.question_bank (tenant_id, created_by);
CREATE INDEX question_bank_updated_by ON app.question_bank (tenant_id, updated_by);
CREATE INDEX question_bank_retired_by ON app.question_bank (tenant_id, retired_by)
  WHERE retired_by IS NOT NULL;
CREATE TRIGGER set_created_at BEFORE INSERT ON app.question_bank
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER set_updated_at BEFORE INSERT OR UPDATE ON app.question_bank
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- What a question asks and how it is answered stay as saved: only the
-- wording and hint inside it may change, and each change is a new version.
CREATE FUNCTION app.keep_question_bank_shape()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.question_type IS DISTINCT FROM OLD.question_type
     OR (NEW.question - 'label' - 'hint') IS DISTINCT FROM (OLD.question - 'label' - 'hint') THEN
    RAISE EXCEPTION 'A banked question keeps its type and answers once saved.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.question IS DISTINCT FROM OLD.question AND NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'A change to a banked question counts a new version.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_question_bank_shape BEFORE UPDATE ON app.question_bank
  FOR EACH ROW EXECUTE FUNCTION app.keep_question_bank_shape();

GRANT SELECT,
  INSERT (tenant_id, question, question_type, label, topic, created_by, updated_by),
  UPDATE (question, label, topic, version, retired_at, retired_by, updated_by)
  ON app.question_bank TO app_api;
