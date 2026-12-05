-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0116, up: app_api may re-point the party keys of grants in a
-- merge (B17-03, ADR 0025), the precondition modules/grants/src/contracts/
-- party/repoint.ts names. Each key gets a column grant, as crm's did (0063):
-- row-level security keeps every write to the transaction's tenant, and each
-- key's composite foreign key refuses a party of another tenant. Where an
-- earlier rule fixed a row, the rule now lets a key move only on its own: a
-- move that changes any other column in the same update is refused, so a
-- move never changes a status, outcome, amount, answer or send record (rule
-- 9). A withdrawn application, a sent decision email, a revoked adjustment
-- and a sent reminder move too, without counting an attempt. Only erasure's
-- functions clear a reminder's or notification's recipient, and a cleared
-- one stays cleared. The
-- organisation snapshot is never re-pointed (ADR 0017): its foreign key
-- still refuses to move an application that holds one.

-- Otherwise as migration 0033.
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

-- Otherwise as migration 0013.
CREATE OR REPLACE FUNCTION grants.record_decision_email_attempt()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.recipient_person_id IS DISTINCT FROM OLD.recipient_person_id THEN
    IF pg_catalog.to_jsonb(NEW) - 'recipient_person_id'
       IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'recipient_person_id' THEN
      RAISE EXCEPTION 'An email''s recipient moves only on its own.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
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

-- Otherwise as migration 0051. An extension names its application with the
-- organisation, so the two move in one statement, whose end the foreign key
-- is checked at.
CREATE OR REPLACE FUNCTION grants.keep_adjustment()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF NEW.organisation_id IS DISTINCT FROM OLD.organisation_id THEN
    IF pg_catalog.to_jsonb(NEW) - 'organisation_id'
       IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'organisation_id' THEN
      RAISE EXCEPTION 'An adjustment''s organisation moves only on its own.'
        USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    RETURN NEW;
  END IF;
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

-- Otherwise as migration 0061, but only grants.erase_reminders (0062) clears
-- the recipient.
CREATE OR REPLACE FUNCTION grants.keep_reminder_email()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF OLD.recipient_person_id IS NOT NULL AND NEW.recipient_person_id IS NULL
     AND current_user <> 'owner_grants_erase_reminders' THEN
    RAISE EXCEPTION 'Only erasure clears a reminder''s recipient.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.recipient_person_id IS DISTINCT FROM OLD.recipient_person_id
     AND OLD.recipient_person_id IS NOT NULL AND NEW.recipient_person_id IS NOT NULL THEN
    IF pg_catalog.to_jsonb(NEW) - 'recipient_person_id'
       IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'recipient_person_id' THEN
      RAISE EXCEPTION 'A reminder''s recipient moves only on its own.'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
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

-- Erasure clears a notification's recipient (0052), which stays cleared, as
-- a reminder's does.
CREATE FUNCTION grants.keep_cleared_recipient()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  RAISE EXCEPTION 'A cleared recipient stays cleared.'
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$function$;
CREATE TRIGGER keep_cleared_recipient
  BEFORE UPDATE OF recipient_person_id ON grants.message_notification
  FOR EACH ROW WHEN (OLD.recipient_person_id IS NULL AND NEW.recipient_person_id IS NOT NULL)
  EXECUTE FUNCTION grants.keep_cleared_recipient();

-- Only app.erase_subject_notes (0052) clears a notification's recipient.
CREATE FUNCTION grants.clear_recipient_only_in_erasure()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user <> 'owner_app_erase_notes' THEN
    RAISE EXCEPTION 'Only erasure clears a notification''s recipient.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER clear_recipient_only_in_erasure
  BEFORE UPDATE OF recipient_person_id ON grants.message_notification
  FOR EACH ROW WHEN (OLD.recipient_person_id IS NOT NULL AND NEW.recipient_person_id IS NULL)
  EXECUTE FUNCTION grants.clear_recipient_only_in_erasure();

GRANT UPDATE (applicant_person_id, organisation_id) ON grants.application TO app_api;
GRANT UPDATE (recipient_person_id) ON grants.decision_email TO app_api;
GRANT UPDATE (organisation_id) ON grants.adjustment TO app_api;
GRANT UPDATE (recipient_person_id) ON grants.message_notification TO app_api;
GRANT UPDATE (recipient_person_id) ON grants.reminder_email TO app_api;
