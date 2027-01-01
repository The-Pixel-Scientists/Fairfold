-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0740, down: changes an applicant had not sent are kept nowhere, and
-- a file taken off is never put back. Refused while any such changes are kept,
-- for they would be lost.

-- The check sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.submitted_answers ADD CONSTRAINT rollback_empty CHECK (NOT unsent);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0740 cannot be rolled back while changes that were not sent are kept: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

ALTER TABLE grants.submitted_answers
  DROP CONSTRAINT rollback_empty,
  DROP CONSTRAINT submitted_answers_once,
  DROP COLUMN unsent,
  ADD CONSTRAINT submitted_answers_once UNIQUE (tenant_id, revision_id);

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
