-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0340, down: an application is its applicant's alone again, and a
-- grantee's applicant messages come from the applicant only (migration 0052).

CREATE OR REPLACE FUNCTION app.check_applicant_message()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM FROM grants.application_message l
    JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
   WHERE l.tenant_id = NEW.tenant_id AND l.thread_id = NEW.thread_id
     AND a.applicant_person_id = NEW.author_person_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An applicant message must come from the application''s own applicant.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

DROP TABLE grants.variation_request;
DROP FUNCTION grants.check_variation_request();
DROP TABLE grants.application_handover;
DROP FUNCTION grants.check_application_handover();
DROP FUNCTION grants.works_on_application(uuid, uuid, uuid);
DROP TABLE grants.application_colleague;
DROP FUNCTION grants.check_application_colleague();
