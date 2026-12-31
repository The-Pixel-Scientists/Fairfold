-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0610, down: an applicant's changes go over what they submitted
-- again. Refused while any earlier answers or replaced file are kept, for
-- they would be lost.

-- The checks see every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.submitted_answers ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE grants.application_file
    ADD CONSTRAINT rollback_empty CHECK (removed_at IS NULL);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0610 cannot be rolled back while the answers from before a change are kept: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DROP TRIGGER check_application_file ON grants.application_file;
CREATE TRIGGER check_application_file AFTER INSERT OR DELETE ON grants.application_file
  FOR EACH ROW EXECUTE FUNCTION grants.check_application_file();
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
  PERFORM FROM grants.application a
    WHERE a.tenant_id = link.tenant_id AND a.id = link.application_id
      AND (a.status = 'draft'
           OR (a.status = 'submitted'
               AND grants.application_in_revision(a.tenant_id, a.id)))
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Files are added to or removed from a draft application only.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM app.link_file(link.file_id);
  ELSE
    PERFORM app.release_file(link.file_id);
  END IF;
  RETURN NULL;
END
$function$;

REVOKE UPDATE (removed_at) ON grants.application_file FROM app_api;
ALTER TABLE grants.application_file DROP COLUMN removed_at;
SELECT app.deny_command('grants.application_file', 'UPDATE');
DROP TABLE grants.submitted_answers;
