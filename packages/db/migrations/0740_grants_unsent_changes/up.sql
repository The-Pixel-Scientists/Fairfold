-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0740, up: changes an applicant had not sent are kept beside what
-- they did send (migration 0610).
--
-- Staff who took back a request for changes left the application with whatever
-- its applicant had typed by then, which the applicant had never sent. The
-- answers last sent now go back, and these are kept:
--
-- - grants.submitted_answers.unsent: the row holds the changes that were under
--   way when the request was taken back, one for each request. It is never
--   changed, and goes when the applicant is erased, as the others do.
-- - grants.application_file.removed_at: a file taken off while the application
--   was back for changes is put back with the answers that name it, and only
--   then.

ALTER TABLE grants.submitted_answers
  ADD COLUMN unsent boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT submitted_answers_once,
  ADD CONSTRAINT submitted_answers_once UNIQUE (tenant_id, revision_id, unsent);
GRANT INSERT (unsent) ON grants.submitted_answers TO app_api;

-- As migration 0610, and a link marked removed is put back where the answers
-- kept for the open request name its file.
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
    IF pg_catalog.to_jsonb(NEW) - 'removed_at'
       IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'removed_at' THEN
      RAISE EXCEPTION 'A file''s link is only ever marked removed, or put back.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF OLD.removed_at IS NULL THEN
      IF NEW.removed_at IS DISTINCT FROM pg_catalog.now() THEN
        RAISE EXCEPTION 'A file''s link is marked removed at the time it is removed.'
          USING ERRCODE = 'object_not_in_prerequisite_state';
      END IF;
    ELSIF NEW.removed_at IS NOT NULL OR NOT EXISTS (
      SELECT FROM grants.submitted_answers k
        JOIN grants.application_revision r
          ON r.tenant_id = k.tenant_id AND r.id = k.revision_id
       WHERE k.tenant_id = NEW.tenant_id AND k.application_id = NEW.application_id
         AND NOT k.unsent AND r.closing IS NULL
         AND k.answers -> NEW.field_id @> pg_catalog.to_jsonb(NEW.file_id::text)) THEN
      RAISE EXCEPTION 'A file is put back only with the submitted answers that name it.'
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
