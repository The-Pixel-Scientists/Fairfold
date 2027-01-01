-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0610, up: what an application said before it was sent back for
-- changes is kept (migration 0300).
--
-- The applicant's changes were written over what they had submitted, so
-- nobody could say what had changed, and a file they replaced was gone.
--
-- - grants.submitted_answers holds the answers as they stood when staff sent
--   the application back, one row for each request, made at the first change.
--   A file question holds the ids of its files. It is never changed. It goes
--   when the applicant is erased, and is included in what they are given
--   about themselves.
-- - grants.application_file.removed_at: a file taken off while the
--   application is back for changes keeps its link, so it stays in the store,
--   opens for staff and is erased with the application. A draft's file is
--   still let go, as before.

CREATE TABLE grants.submitted_answers (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  answers_version integer NOT NULL CHECK (answers_version >= 1),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  kept_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT submitted_answers_once UNIQUE (tenant_id, revision_id),
  FOREIGN KEY (tenant_id, application_id)
    REFERENCES grants.application (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, revision_id)
    REFERENCES grants.application_revision (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX submitted_answers_application
  ON grants.submitted_answers (tenant_id, application_id);
SELECT app.enable_tenant_rls('grants.submitted_answers');
SELECT app.deny_command('grants.submitted_answers', 'UPDATE');
-- Nothing is kept about an erased applicant.
CREATE TRIGGER keep_erased BEFORE INSERT OR UPDATE OF answers ON grants.submitted_answers
  FOR EACH ROW EXECUTE FUNCTION grants.keep_reference_erased();
GRANT SELECT, INSERT (tenant_id, application_id, revision_id, answers_version, answers)
   ON grants.submitted_answers TO app_api;
-- The worker makes the file for a subject access request, and erases.
GRANT SELECT, DELETE ON grants.submitted_answers TO app_worker;

ALTER TABLE grants.application_file ADD COLUMN removed_at timestamptz;
DROP POLICY deny_update ON grants.application_file;
GRANT UPDATE (removed_at) ON grants.application_file TO app_api;
GRANT SELECT (removed_at) ON grants.application_file TO app_worker;

-- As migration 0300, and a link is marked removed once, while its
-- application is open for changes. Marking it does not let the file go.
CREATE OR REPLACE FUNCTION grants.check_application_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  link grants.application_file;
BEGIN
  IF TG_OP = 'DELETE' THEN
    link := OLD;
  ELSE
    link := NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NULL;
    END IF;
    IF OLD.removed_at IS NOT NULL OR NEW.removed_at IS DISTINCT FROM pg_catalog.now()
       OR pg_catalog.to_jsonb(NEW) - 'removed_at'
          IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'removed_at' THEN
      RAISE EXCEPTION 'A file''s link is only ever marked removed, once.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
  END IF;
  PERFORM FROM grants.application a
    WHERE a.tenant_id = link.tenant_id AND a.id = link.application_id
      AND ((a.status = 'draft' AND TG_OP <> 'UPDATE')
           OR (a.status = 'submitted'
               AND grants.application_in_revision(a.tenant_id, a.id)))
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Files are added to or removed from a draft application only.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(link.file_id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM app.release_file(link.file_id);
  END IF;
  RETURN NULL;
END
$function$;
DROP TRIGGER check_application_file ON grants.application_file;
CREATE TRIGGER check_application_file AFTER INSERT OR UPDATE OR DELETE ON grants.application_file
  FOR EACH ROW EXECUTE FUNCTION grants.check_application_file();
