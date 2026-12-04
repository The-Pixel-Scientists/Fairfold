-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0116, down: take back app_api's re-point of the grants party
-- keys, and restore the rules of migrations 0033, 0013, 0051 and 0061 that
-- fixed them. Rows a merge moved stay where they are.

REVOKE UPDATE (recipient_person_id) ON grants.reminder_email FROM app_api;
REVOKE UPDATE (recipient_person_id) ON grants.message_notification FROM app_api;
REVOKE UPDATE (organisation_id) ON grants.adjustment FROM app_api;
REVOKE UPDATE (recipient_person_id) ON grants.decision_email FROM app_api;
REVOKE UPDATE (applicant_person_id, organisation_id) ON grants.application FROM app_api;

DROP TRIGGER clear_recipient_only_in_erasure ON grants.message_notification;
DROP FUNCTION grants.clear_recipient_only_in_erasure();
DROP TRIGGER keep_cleared_recipient ON grants.message_notification;
DROP FUNCTION grants.keep_cleared_recipient();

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

CREATE OR REPLACE FUNCTION grants.record_decision_email_attempt()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.status = 'sent' THEN
    RAISE EXCEPTION 'A sent email never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.status = 'pending' THEN
    RAISE EXCEPTION 'An attempt to send an email ends sent or failed.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.attempts := OLD.attempts + 1;
  NEW.last_attempt_at := pg_catalog.now();
  IF NEW.status = 'sent' THEN
    NEW.sent_at := pg_catalog.now();
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION grants.keep_adjustment()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'A revoked adjustment never changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.tenant_id, NEW.id, NEW.round_id, NEW.organisation_id, NEW.application_id, NEW.kind,
      NEW.closes_at, NEW.reason_code, NEW.granted_by, NEW.granted_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.round_id, OLD.organisation_id, OLD.application_id, OLD.kind,
      OLD.closes_at, OLD.reason_code, OLD.granted_by, OLD.granted_at) THEN
    RAISE EXCEPTION 'Only the revocation of an adjustment can change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.revoked_at := CASE WHEN NEW.revoked_by IS NOT NULL THEN pg_catalog.now() END;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION grants.keep_reminder_email()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.kind, NEW.application_id, NEW.assignment_id,
      NEW.template_version_id, NEW.occurrence, NEW.created_at) IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.kind, OLD.application_id, OLD.assignment_id,
      OLD.template_version_id, OLD.occurrence, OLD.created_at)
     OR (NEW.recipient_person_id IS DISTINCT FROM OLD.recipient_person_id
         AND NEW.recipient_person_id IS NOT NULL) THEN
    RAISE EXCEPTION 'What a reminder is about, and who it is for, never change.'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.attempts := OLD.attempts;
  NEW.last_attempt_at := OLD.last_attempt_at;
  NEW.sent_at := OLD.sent_at;
  RETURN NEW;
END
$function$;
