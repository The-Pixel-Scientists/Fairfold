-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0491, down: one thread of messages on an application again, in
-- the portal alone. It refuses, before it changes anything, while an
-- application holds a second conversation, or one with one person, an
-- automatic message or an email: each would be lost or shown to everyone.

DO $refuse$
DECLARE
  held boolean;
BEGIN
  BEGIN
    ALTER TABLE grants.message_email ADD CONSTRAINT rollback_empty CHECK (false);
    ALTER TABLE grants.reply_inbox ADD CONSTRAINT rollback_empty CHECK (false);
    ALTER TABLE grants.application_message
      ADD CONSTRAINT rollback_plain CHECK (audience_person_id IS NULL AND about IS NULL),
      ADD CONSTRAINT rollback_one UNIQUE (tenant_id, application_id);
    ALTER TABLE app.message
      ADD CONSTRAINT rollback_length CHECK (char_length(body) <= 2000),
      ADD CONSTRAINT rollback_author CHECK (side = 'applicant' OR author_membership_id IS NOT NULL);
  EXCEPTION WHEN check_violation OR unique_violation THEN
    RAISE EXCEPTION 'Migration 0491 cannot be rolled back while an application holds more than one conversation, or an email or automatic message: it would be lost.'
      USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
  END;
  SELECT EXISTS (SELECT FROM pgboss.job
                  WHERE name IN ('grants.reply_mail', 'grants.reply_mail.dead')
                    AND state IN ('created', 'retry', 'active')) INTO held;
  IF held THEN
    RAISE EXCEPTION 'Queue grants.reply_mail holds jobs. Let the worker finish them before this rollback.';
  END IF;
END
$refuse$;

DELETE FROM app.job_queue WHERE name IN ('grants.reply_mail', 'grants.reply_mail.dead');
SELECT pgboss.delete_queue('grants.reply_mail');
SELECT pgboss.delete_queue('grants.reply_mail.dead');

-- app.erase_file() as migration 0467 made it.
GRANT CREATE ON SCHEMA app TO owner_app_erase_file;
SET LOCAL ROLE owner_app_erase_file;
CREATE OR REPLACE FUNCTION app.erase_file(file_id uuid, job_request_id uuid)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  erased integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM app.job_request r
    JOIN party.party p ON p.tenant_id = r.tenant_id AND p.id::text = r.filters ->> 'partyId'
   WHERE r.tenant_id = erase_tenant AND r.id = erase_file.job_request_id
     AND r.kind = 'erasure' AND r.permission = 'platform.erasure.request'
     AND r.status = 'running' AND p.status = 'erased';
  IF NOT FOUND
     AND NOT (erase_file.job_request_id IS NULL
              AND EXISTS (SELECT FROM app.restore_mode m WHERE m.active)
              AND EXISTS (SELECT FROM party.party p
                            JOIN app.erasure_ledger e
                              ON e.tenant_id = p.tenant_id AND e.subject_party_id = p.id
                           WHERE p.tenant_id = erase_tenant AND p.status = 'erased'
                             AND e.kind = 'party_erased'
                             AND p.id IN (
                               SELECT a.applicant_person_id
                                 FROM grants.application_file l
                                 JOIN grants.application a
                                   ON a.tenant_id = l.tenant_id AND a.id = l.application_id
                                WHERE l.tenant_id = erase_tenant AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT about.party_id
                                 FROM crm.logged_email_file l
                                 JOIN crm.logged_email_party about
                                   ON about.tenant_id = l.tenant_id AND about.email_id = l.email_id
                                WHERE l.tenant_id = erase_tenant
                                  AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT v.person_id
                                 FROM volunteers.receipt l
                                 JOIN volunteers.expense_claim c
                                   ON c.tenant_id = l.tenant_id AND c.id = l.claim_id
                                 JOIN volunteers.volunteer v
                                   ON v.tenant_id = c.tenant_id AND v.id = c.volunteer_id
                                WHERE l.tenant_id = erase_tenant
                                  AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT q.subject_person_id
                                 FROM privacy.request_file l
                                 JOIN privacy.rights_request q
                                   ON q.tenant_id = l.tenant_id AND q.id = l.request_id
                                WHERE l.tenant_id = erase_tenant
                                  AND l.file_id = erase_file.file_id))) THEN
    RAISE EXCEPTION 'Erasing a file needs a running erasure request of this tenant whose party is erased, or in restore mode its ledger row.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE app.file f SET erased_at = pg_catalog.now()
   WHERE f.tenant_id = erase_tenant AND f.id = erase_file.file_id AND f.erased_at IS NULL;
  GET DIAGNOSTICS erased = ROW_COUNT;
  RETURN erased = 1;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_erase_file;
REVOKE SELECT (tenant_id, thread_id, application_id, audience_person_id)
   ON grants.application_message FROM owner_app_erase_file;

-- app.erase_subject_notes() as migration 0052 made it.
GRANT CREATE ON SCHEMA app TO owner_app_erase_notes;
SET LOCAL ROLE owner_app_erase_notes;
CREATE OR REPLACE FUNCTION app.erase_subject_notes(party_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erase_tenant CONSTANT uuid := app.current_tenant_id();
  notes integer;
  messages integer;
  notifications integer;
BEGIN
  IF erase_tenant IS NULL THEN
    RAISE EXCEPTION 'Erasure needs a tenant.' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  PERFORM FROM party.party p
   WHERE p.tenant_id = erase_tenant AND p.id = erase_subject_notes.party_id
     AND p.status = 'erased';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A party''s notes are erased only once the party is erased in this tenant.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;

  UPDATE app.note n
     SET body = 'erased'
    FROM grants.application_note l
    JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
   WHERE n.tenant_id = erase_tenant AND l.tenant_id = n.tenant_id AND l.note_id = n.id
     AND a.applicant_person_id = erase_subject_notes.party_id AND n.body <> 'erased';
  GET DIAGNOSTICS notes = ROW_COUNT;

  UPDATE app.message m
     SET body = 'erased'
    FROM grants.application_message l
    JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
   WHERE m.tenant_id = erase_tenant AND l.tenant_id = m.tenant_id AND l.thread_id = m.thread_id
     AND a.applicant_person_id = erase_subject_notes.party_id AND m.body <> 'erased';
  GET DIAGNOSTICS messages = ROW_COUNT;

  UPDATE grants.message_notification o
     SET recipient_person_id = NULL,
         status = CASE WHEN o.status = 'queued' THEN 'failed' ELSE o.status END,
         error_code = CASE WHEN o.status = 'queued' THEN 'no_address' ELSE o.error_code END
   WHERE o.tenant_id = erase_tenant AND o.recipient_person_id = erase_subject_notes.party_id;
  GET DIAGNOSTICS notifications = ROW_COUNT;

  RETURN pg_catalog.jsonb_build_object('app.note', notes, 'app.message', messages,
                                       'grants.message_notification', notifications);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_erase_notes;
REVOKE SELECT (author_person_id) ON app.message FROM owner_app_erase_notes;
REVOKE SELECT (tenant_id, id) ON app.message_thread FROM owner_app_erase_notes;

-- crm.receive_logged_email() as migration 0295 made it.
GRANT CREATE ON SCHEMA crm TO owner_crm_receive_logged_email;
SET LOCAL ROLE owner_crm_receive_logged_email;
CREATE OR REPLACE FUNCTION crm.receive_logged_email(token text, message bytea, request_id uuid)
  RETURNS uuid
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  found_tenant uuid;
  waiting integer;
BEGIN
  IF app.current_tenant_id() IS NOT NULL
     OR receive_logged_email.token IS NULL
     OR receive_logged_email.token !~ '^[a-z2-7]{16}$'
     OR receive_logged_email.message IS NULL
     OR pg_catalog.octet_length(receive_logged_email.message) NOT BETWEEN 1 AND 15728640
     OR receive_logged_email.request_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT a.tenant_id INTO found_tenant
    FROM crm.mail_log_address a
    JOIN app.tenant t ON t.id = a.tenant_id
    JOIN app.tenant_module m ON m.tenant_id = a.tenant_id AND m.module = 'crm'
   WHERE a.token = receive_logged_email.token AND a.enabled
     AND t.status = 'active' AND m.enabled;
  IF found_tenant IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT pg_catalog.count(*) INTO waiting
    FROM crm.mail_inbox i
   WHERE i.tenant_id = found_tenant AND i.status = 'waiting';
  IF waiting >= 500 THEN
    RETURN NULL;
  END IF;
  INSERT INTO crm.mail_inbox (tenant_id, message, request_id)
  VALUES (found_tenant, receive_logged_email.message, receive_logged_email.request_id);
  RETURN found_tenant;
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA crm FROM owner_crm_receive_logged_email;
ALTER POLICY receive_logged_email_select ON app.tenant_module USING (module = 'crm');

-- app.check_applicant_message() as migration 0381 made it.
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
     AND grants.works_on_application(a.tenant_id, a.id, NEW.author_person_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An applicant message must come from someone who works on the application.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER link_logged_email_file ON crm.logged_email_file;
DROP FUNCTION crm.link_logged_email_file();
REVOKE EXECUTE ON FUNCTION app.link_file(uuid) FROM app_mail_log;

DROP TABLE grants.message_email_file;
DROP FUNCTION grants.keep_message_email_file();
DROP TABLE grants.message_email;
DROP TABLE grants.reply_inbox;
DROP TABLE grants.message_address;
DROP FUNCTION grants.keep_message_email();
DROP FUNCTION grants.refuse_erased_email();
REVOKE USAGE ON SCHEMA grants FROM owner_crm_receive_logged_email;

REVOKE SELECT (created_by) ON grants.application FROM app_mail_log;
REVOKE EXECUTE ON FUNCTION grants.works_on_application(uuid, uuid, uuid) FROM app_mail_log;
REVOKE SELECT (tenant_id, application_id, person_id, ending) ON grants.application_colleague
   FROM app_mail_log;
REVOKE SELECT (tenant_id, id), INSERT (tenant_id, thread_id, side, body, author_person_id)
   ON app.message FROM app_mail_log;
REVOKE SELECT (tenant_id, application_id, thread_id) ON grants.application_message
   FROM app_mail_log;
REVOKE INSERT (tenant_id, message_id, recipient_person_id, template_version_id, status,
               error_code, sent_at)
   ON grants.message_notification FROM app_worker;
REVOKE INSERT (tenant_id, application_id, thread_id) ON grants.application_message
   FROM app_worker;
REVOKE INSERT (tenant_id, thread_id, side, body) ON app.message FROM app_worker;
REVOKE INSERT (tenant_id) ON app.message_thread FROM app_worker;

DROP INDEX grants.message_notification_message;
ALTER TABLE grants.message_notification DROP COLUMN carries_text;

CREATE OR REPLACE FUNCTION app.refuse_erased_applicant_message()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  applicant uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.body = 'erased' THEN
    RETURN NEW;
  END IF;
  SELECT a.applicant_person_id INTO applicant
    FROM grants.application_message l
    JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
   WHERE l.tenant_id = NEW.tenant_id AND l.thread_id = NEW.thread_id;
  IF party.is_erased(NEW.tenant_id, applicant) THEN
    RAISE EXCEPTION 'An erased applicant''s messages never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

DROP TRIGGER check_conversation ON grants.application_message;
DROP TRIGGER refuse_erased_party ON grants.application_message;
DROP FUNCTION grants.check_conversation();
ALTER TABLE grants.application_message
  DROP CONSTRAINT rollback_plain,
  DROP CONSTRAINT application_message_about_everyone,
  DROP CONSTRAINT application_message_report,
  DROP COLUMN audience_person_id,
  DROP COLUMN about,
  DROP COLUMN progress_report_id,
  DROP CONSTRAINT rollback_one,
  ADD CONSTRAINT application_message_tenant_id_application_id_key
    UNIQUE (tenant_id, application_id);
DROP INDEX grants.application_message_application;
SELECT app.deny_command('grants.application_message', 'UPDATE');

ALTER TABLE app.message
  DROP CONSTRAINT rollback_length,
  DROP CONSTRAINT rollback_author,
  DROP CONSTRAINT message_body_length,
  ADD CONSTRAINT message_body_length CHECK (char_length(body) BETWEEN 1 AND 2000),
  DROP CONSTRAINT message_author_matches_side,
  ADD CONSTRAINT message_author_matches_side CHECK (
    (side = 'staff') = (author_membership_id IS NOT NULL)
    AND (side = 'applicant') = (author_person_id IS NOT NULL));

CREATE OR REPLACE FUNCTION app.keep_message_thread()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.created_at) IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.created_at) THEN
    RAISE EXCEPTION 'Only the read times of a message thread can change.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.applicant_read_at IS DISTINCT FROM OLD.applicant_read_at THEN
    NEW.applicant_read_at := GREATEST(pg_catalog.now(), OLD.applicant_read_at);
  END IF;
  IF NEW.staff_read_at IS DISTINCT FROM OLD.staff_read_at THEN
    NEW.staff_read_at := GREATEST(pg_catalog.now(), OLD.staff_read_at);
  END IF;
  RETURN NEW;
END
$function$;
ALTER TABLE app.message_thread DROP COLUMN subject;
