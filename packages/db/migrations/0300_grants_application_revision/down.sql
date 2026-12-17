-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0300, down: no revisions. A submitted application's answers and
-- files never change again (migrations 0116 and 0041).

CREATE OR REPLACE FUNCTION grants.check_application_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user = 'owner_grants_clear_answer_fields' THEN
    RETURN NEW;
  END IF;
  IF (NEW.applicant_person_id, NEW.organisation_id)
     IS DISTINCT FROM (OLD.applicant_person_id, OLD.organisation_id) THEN
    IF pg_catalog.to_jsonb(NEW) - ARRAY['applicant_person_id', 'organisation_id']
       IS DISTINCT FROM
       pg_catalog.to_jsonb(OLD) - ARRAY['applicant_person_id', 'organisation_id'] THEN
      RAISE EXCEPTION 'An application''s applicant and organisation move only on their own.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.answers IS DISTINCT FROM OLD.answers
     AND party.is_erased(NEW.tenant_id, NEW.applicant_person_id) THEN
    RAISE EXCEPTION 'An erased applicant''s answers never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'withdrawn' THEN
    RAISE EXCEPTION 'A withdrawn application never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status <> 'draft' AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'A submitted application cannot go back to draft.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'withdrawn' THEN
    RAISE EXCEPTION 'Only a submitted application can be withdrawn.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status <> 'draft'
     AND (NEW.answers, NEW.answers_version, NEW.submitted_at, NEW.submitted_late)
         IS DISTINCT FROM
         (OLD.answers, OLD.answers_version, OLD.submitted_at, OLD.submitted_late) THEN
    RAISE EXCEPTION 'The answers and submission of a submitted application never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'submitted' THEN
    NEW.submitted_at := pg_catalog.now();
  END IF;
  IF OLD.status = 'submitted' AND NEW.status = 'withdrawn' THEN
    NEW.withdrawn_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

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
    WHERE a.tenant_id = link.tenant_id AND a.id = link.application_id AND a.status = 'draft'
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

DROP FUNCTION grants.application_in_revision(uuid, uuid);
DROP TABLE grants.application_revision;
DROP FUNCTION grants.check_application_revision();
DROP FUNCTION grants.check_application_revision_opens();
