-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0487, up: several conversations on an application, by email as
-- well as in the portal (ADR 0096). An application held one thread of
-- messages. Now it holds any number, each with a subject, and each with
-- everyone who works on the application or with one of them.
--
-- - app.message_thread gains its subject. A thread from before held whatever
--   either side wrote, so its subject says only that.
-- - app.message takes the longer text an email holds, and a message from the
--   funder that no member wrote: one Fairfold sent, such as a reminder.
-- - grants.application_message no longer allows one thread alone. It names
--   the one person a conversation is with, when it is not with everyone, and
--   what an automatic one is about, so a report's reminders share one.
-- - grants.message_address keeps the reply address each person was given in
--   each conversation. grants.reply_inbox holds an email sent to one until
--   the job reads it, and grants.message_email what became of it: added to
--   the conversation, or held for staff to add or set aside.
--   grants.message_email_file lists its attachments.
--
-- An email comes in by the mail log's own route, relay, settings and approved
-- function (migration 0295, ADR 0062), which now knows a reply address by its
-- length, and is read as the same role, app_mail_log. So a server that logs
-- email needs nothing more, and one that does not still has the portal.

ALTER TABLE app.message_thread
  ADD COLUMN subject text NOT NULL DEFAULT 'Messages about your application'
    CONSTRAINT message_thread_subject CHECK (
      char_length(subject) BETWEEN 1 AND 200 AND subject = btrim(subject)
      AND subject !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]');
ALTER TABLE app.message_thread ALTER COLUMN subject DROP DEFAULT;

-- Otherwise as migration 0052: the subject is fixed when the conversation
-- starts, and only erasure clears it.
CREATE OR REPLACE FUNCTION app.keep_message_thread()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF (NEW.tenant_id, NEW.id, NEW.created_at) IS DISTINCT FROM
     (OLD.tenant_id, OLD.id, OLD.created_at)
     OR (NEW.subject IS DISTINCT FROM OLD.subject AND NEW.subject <> 'erased') THEN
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

-- What a person types is held to a shorter length by the API. A message from
-- the funder with no author is one Fairfold sent.
ALTER TABLE app.message
  DROP CONSTRAINT message_body_length,
  ADD CONSTRAINT message_body_length CHECK (char_length(body) BETWEEN 1 AND 50000),
  DROP CONSTRAINT message_author_matches_side,
  ADD CONSTRAINT message_author_matches_side CHECK (
    (side = 'applicant') = (author_person_id IS NOT NULL)
    AND (side = 'staff' OR author_membership_id IS NULL));

ALTER TABLE grants.application_message
  DROP CONSTRAINT application_message_tenant_id_application_id_key,
  ADD COLUMN audience_person_id uuid,
  ADD COLUMN about text CHECK (about IN ('report', 'decision', 'agreement')),
  ADD COLUMN progress_report_id uuid,
  -- A report removed since leaves its conversation, naming none.
  ADD CONSTRAINT application_message_report CHECK (
    progress_report_id IS NULL OR about = 'report'),
  -- What Fairfold writes about is everyone's.
  ADD CONSTRAINT application_message_about_everyone CHECK (
    about IS NULL OR audience_person_id IS NULL),
  ADD FOREIGN KEY (tenant_id, audience_person_id)
    REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  ADD FOREIGN KEY (tenant_id, progress_report_id)
    REFERENCES grants.progress_report (tenant_id, id) ON DELETE SET NULL (progress_report_id);
CREATE INDEX application_message_application
  ON grants.application_message (tenant_id, application_id);
CREATE INDEX application_message_audience
  ON grants.application_message (tenant_id, audience_person_id)
  WHERE audience_person_id IS NOT NULL;
-- One conversation about each report, and one each about the decision and the agreement.
CREATE UNIQUE INDEX application_message_one_per_report
  ON grants.application_message (tenant_id, progress_report_id)
  WHERE progress_report_id IS NOT NULL;
CREATE UNIQUE INDEX application_message_one_about
  ON grants.application_message (tenant_id, application_id, about)
  WHERE about IN ('decision', 'agreement');

-- A conversation with one person is with somebody who works on the
-- application when it starts. After that a merge may move the person
-- (ADR 0025), on their own, and nothing else changes but a removed report.
CREATE FUNCTION grants.check_conversation()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.audience_person_id IS NOT NULL
       AND NOT grants.works_on_application(NEW.tenant_id, NEW.application_id,
                                           NEW.audience_person_id) THEN
      RAISE EXCEPTION 'A conversation is with somebody who works on the application.'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.progress_report_id IS NULL
     AND pg_catalog.to_jsonb(NEW) - 'progress_report_id'
         = pg_catalog.to_jsonb(OLD) - 'progress_report_id' THEN
    RETURN NEW;
  END IF;
  IF OLD.audience_person_id IS NULL OR NEW.audience_person_id IS NULL
     OR pg_catalog.to_jsonb(NEW) - 'audience_person_id'
        IS DISTINCT FROM pg_catalog.to_jsonb(OLD) - 'audience_person_id' THEN
    RAISE EXCEPTION 'Who a conversation is with, and what it is about, never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER check_conversation BEFORE INSERT OR UPDATE ON grants.application_message
  FOR EACH ROW EXECUTE FUNCTION grants.check_conversation();
CREATE TRIGGER refuse_erased_party
  BEFORE INSERT OR UPDATE OF audience_person_id ON grants.application_message
  FOR EACH ROW WHEN (NEW.audience_person_id IS NOT NULL)
  EXECUTE FUNCTION party.refuse_erased_party('audience_person_id');
DROP POLICY deny_update ON grants.application_message;

-- Otherwise as migration 0052: a conversation with one person is closed to
-- new messages once they are erased, as the applicant's are.
CREATE OR REPLACE FUNCTION app.refuse_erased_applicant_message()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  applicant uuid;
  audience uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.body = 'erased' THEN
    RETURN NEW;
  END IF;
  SELECT a.applicant_person_id, l.audience_person_id INTO applicant, audience
    FROM grants.application_message l
    JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
   WHERE l.tenant_id = NEW.tenant_id AND l.thread_id = NEW.thread_id;
  IF party.is_erased(NEW.tenant_id, applicant) OR party.is_erased(NEW.tenant_id, audience) THEN
    RAISE EXCEPTION 'An erased applicant''s messages never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;

-- The reply address one person was given in one conversation. The token is
-- the part after the plus sign: 32 characters, where the mail log's own has
-- 16. Whoever holds it can write to the conversation, so no API role reads it.
-- A person may hold two once a merge brings their records together.
CREATE TABLE grants.message_address (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL,
  person_id uuid NOT NULL,
  token text NOT NULL UNIQUE CHECK (token ~ '^[a-z2-7]{32}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, thread_id)
    REFERENCES grants.application_message (tenant_id, thread_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX message_address_person ON grants.message_address (tenant_id, person_id);
CREATE INDEX message_address_thread ON grants.message_address (tenant_id, thread_id, person_id);
SELECT app.enable_tenant_rls('grants.message_address');
SELECT app.deny_command('grants.message_address', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.message_address
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON grants.message_address
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');

-- As migration 0381, but in a conversation with one person the message comes
-- from that person, and somebody who was written to in a conversation may
-- still answer it by email after they stop working on the application.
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
     AND (l.audience_person_id IS NULL OR l.audience_person_id = NEW.author_person_id)
     AND (grants.works_on_application(a.tenant_id, a.id, NEW.author_person_id)
          OR EXISTS (SELECT FROM grants.message_address d
                      WHERE d.tenant_id = l.tenant_id AND d.thread_id = l.thread_id
                        AND d.person_id = NEW.author_person_id));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An applicant message must come from someone who works on the application.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$function$;

-- Whether the email carries the message's words, or only says one is waiting.
-- Those from before say only that.
ALTER TABLE grants.message_notification
  ADD COLUMN carries_text boolean NOT NULL DEFAULT false;
CREATE INDEX message_notification_message
  ON grants.message_notification (tenant_id, message_id);

-- A reply as it arrived, held only until the job reads it.
CREATE TABLE grants.reply_inbox (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  address_id uuid NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid NOT NULL,
  message bytea CHECK (octet_length(message) BETWEEN 1 AND 15728640),
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'read', 'repeated', 'refused')),
  problem text CHECK (problem IN ('unreadable', 'erased')),
  finished_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT reply_inbox_state CHECK (
    (status = 'waiting') = (message IS NOT NULL)
    AND (status = 'waiting') = (finished_at IS NULL)
    AND (status = 'refused') = (problem IS NOT NULL)),
  FOREIGN KEY (tenant_id, address_id)
    REFERENCES grants.message_address (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('grants.reply_inbox');
SELECT app.deny_command('grants.reply_inbox', 'SELECT');
SELECT app.deny_command('grants.reply_inbox', 'INSERT');
SELECT app.deny_command('grants.reply_inbox', 'UPDATE');
SELECT app.deny_command('grants.reply_inbox', 'DELETE');
CREATE INDEX reply_inbox_waiting ON grants.reply_inbox (tenant_id, received_at)
  WHERE status = 'waiting';
CREATE INDEX reply_inbox_address ON grants.reply_inbox (tenant_id, address_id);

-- An email that came back to a conversation. person_id is whose reply address
-- it was sent to. One the relay vouches for, from an address of somebody in
-- the conversation, is added as their message. Any other is held, its text
-- here, until staff add it or set it aside; either way the text then goes.
CREATE TABLE grants.message_email (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL,
  person_id uuid NOT NULL,
  message_id uuid,
  header_message_id text CHECK (char_length(header_message_id) BETWEEN 1 AND 998),
  from_name text CHECK (char_length(from_name) BETWEEN 1 AND 200),
  from_address text NOT NULL CHECK (char_length(from_address) BETWEEN 1 AND 320),
  state text NOT NULL CHECK (state IN ('added', 'waiting', 'discarded')),
  held_for text CHECK (held_for IN ('not_vouched', 'other_sender', 'automatic_reply', 'empty')),
  body text CHECK (char_length(body) BETWEEN 1 AND 50000),
  received_at timestamptz NOT NULL,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, message_id),
  CONSTRAINT message_email_state CHECK (
    (state = 'added') = (message_id IS NOT NULL)
    AND (state = 'waiting') = (body IS NOT NULL)
    AND (state <> 'waiting' OR held_for IS NOT NULL)
    AND (decided_by IS NULL) = (decided_at IS NULL)
    AND (decided_by IS NOT NULL) = (state <> 'waiting' AND held_for IS NOT NULL)),
  FOREIGN KEY (tenant_id, thread_id)
    REFERENCES grants.application_message (tenant_id, thread_id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, message_id) REFERENCES app.message (tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, decided_by) REFERENCES app.membership (tenant_id, id)
    ON DELETE RESTRICT
);
-- The relay may hand one email in twice.
CREATE UNIQUE INDEX message_email_once
  ON grants.message_email (tenant_id, thread_id, header_message_id);
CREATE INDEX message_email_person ON grants.message_email (tenant_id, person_id);
CREATE INDEX message_email_waiting ON grants.message_email (tenant_id, thread_id)
  WHERE state = 'waiting';
CREATE INDEX message_email_decided_by ON grants.message_email (tenant_id, decided_by)
  WHERE decided_by IS NOT NULL;
SELECT app.enable_tenant_rls('grants.message_email');
SELECT app.deny_command('grants.message_email', 'INSERT');
SELECT app.deny_command('grants.message_email', 'DELETE');
CREATE TRIGGER set_created_at BEFORE INSERT ON grants.message_email
  FOR EACH ROW EXECUTE FUNCTION app.set_created_at();
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id ON grants.message_email
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');

-- A held email is decided once. A merge moves the person on their own, and
-- erasure clears who it was from and what it said.
CREATE FUNCTION grants.keep_message_email()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF current_user = 'owner_app_erase_notes' THEN
    RETURN NEW;
  END IF;
  IF pg_catalog.to_jsonb(NEW) - 'person_id' = pg_catalog.to_jsonb(OLD) - 'person_id' THEN
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' OR NEW.state = 'waiting'
     OR pg_catalog.to_jsonb(NEW)
          - ARRAY['state', 'message_id', 'body', 'decided_by', 'decided_at']
        IS DISTINCT FROM
        pg_catalog.to_jsonb(OLD)
          - ARRAY['state', 'message_id', 'body', 'decided_by', 'decided_at'] THEN
    RAISE EXCEPTION 'A held email is added or set aside once, and nothing else about it changes.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  NEW.body := NULL;
  NEW.decided_at := pg_catalog.now();
  RETURN NEW;
END
$function$;
CREATE TRIGGER keep_message_email BEFORE UPDATE ON grants.message_email
  FOR EACH ROW EXECUTE FUNCTION grants.keep_message_email();

-- An email's attachments, as crm.logged_email_file (migration 0295). Those of
-- an email that is set aside go with it.
CREATE TABLE grants.message_email_file (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  email_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 99),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  file_id uuid,
  refusal text CHECK (refusal IN (
    'too_large', 'type_not_allowed', 'wrong_extension', 'infected', 'not_checked',
    'bad_file_name', 'too_many')),
  PRIMARY KEY (tenant_id, email_id, position),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT message_email_file_stored CHECK ((file_id IS NULL) <> (refusal IS NULL)),
  FOREIGN KEY (tenant_id, email_id) REFERENCES grants.message_email (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, file_id) REFERENCES app.file (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('grants.message_email_file');
SELECT app.deny_command('grants.message_email_file', 'INSERT');
SELECT app.deny_command('grants.message_email_file', 'UPDATE');

-- One link, one file: removing the link releases the file for the sweep to
-- delete (ADR 0030, ADR 0047).
CREATE FUNCTION grants.keep_message_email_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.file_id IS NOT NULL THEN PERFORM app.link_file(NEW.file_id); END IF;
  ELSIF OLD.file_id IS NOT NULL THEN
    PERFORM app.release_file(OLD.file_id);
  END IF;
  RETURN NULL;
END
$function$;
CREATE TRIGGER keep_message_email_file AFTER INSERT OR DELETE ON grants.message_email_file
  FOR EACH ROW EXECUTE FUNCTION grants.keep_message_email_file();

-- Erased is final (ADR 0027): once the person, or whoever the conversation is
-- about or with, is erased, nothing of an email is written but its erasure.
CREATE FUNCTION grants.refuse_erased_email()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  erased boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'message_email_file' THEN
      IF NEW.name = 'erased' THEN RETURN NEW; END IF;
    ELSIF NEW.from_address = 'erased' AND NEW.from_name IS NULL
          AND NEW.header_message_id IS NULL
          AND (NEW.body IS NULL OR NEW.body = 'erased') THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'message_email_file' THEN
    SELECT party.is_erased(e.tenant_id, e.person_id)
           OR party.is_erased(e.tenant_id, l.audience_person_id)
           OR party.is_erased(e.tenant_id, a.applicant_person_id) INTO erased
      FROM grants.message_email e
      JOIN grants.application_message l ON l.tenant_id = e.tenant_id AND l.thread_id = e.thread_id
      JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
     WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.email_id;
  ELSE
    SELECT party.is_erased(l.tenant_id, NEW.person_id)
           OR party.is_erased(l.tenant_id, l.audience_person_id)
           OR party.is_erased(l.tenant_id, a.applicant_person_id) INTO erased
      FROM grants.application_message l
      JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
     WHERE l.tenant_id = NEW.tenant_id AND l.thread_id = NEW.thread_id;
  END IF;
  IF erased THEN
    RAISE EXCEPTION 'An erased person''s emails never change.'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN NEW;
END
$function$;
CREATE TRIGGER refuse_erased_words
  BEFORE INSERT OR UPDATE OF from_name, from_address, header_message_id, body
  ON grants.message_email
  FOR EACH ROW EXECUTE FUNCTION grants.refuse_erased_email();
CREATE TRIGGER refuse_erased_words BEFORE INSERT OR UPDATE OF name ON grants.message_email_file
  FOR EACH ROW EXECUTE FUNCTION grants.refuse_erased_email();

-- An email the mail log files had no such trigger, and app.record_file_scan()
-- lets a file be linked by nothing else, so one with an attachment was never
-- filed. Its links are never removed.
CREATE FUNCTION crm.link_logged_email_file()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM app.link_file(NEW.file_id);
  RETURN NULL;
END
$function$;
CREATE TRIGGER link_logged_email_file AFTER INSERT ON crm.logged_email_file
  FOR EACH ROW WHEN (NEW.file_id IS NOT NULL)
  EXECUTE FUNCTION crm.link_logged_email_file();
GRANT EXECUTE ON FUNCTION app.link_file(uuid) TO app_mail_log;

-- The API: conversations and their messages, what became of each email, and a
-- held one's decision. It reads who has a reply address, never the address.
GRANT INSERT (subject) ON app.message_thread TO app_api;
GRANT INSERT (audience_person_id, about, progress_report_id), UPDATE (audience_person_id)
   ON grants.application_message TO app_api;
GRANT INSERT (carries_text) ON grants.message_notification TO app_api;
GRANT SELECT (tenant_id, id, thread_id, person_id), UPDATE (person_id)
   ON grants.message_address TO app_api;
GRANT SELECT, UPDATE (state, message_id, body, decided_by, person_id)
   ON grants.message_email TO app_api;
GRANT SELECT, DELETE ON grants.message_email_file TO app_api;

-- The jobs that send email: a conversation for an automatic one, its message,
-- who it went to, and each person's reply address. Subject access and erasure
-- read the rest.
GRANT INSERT (tenant_id, subject) ON app.message_thread TO app_worker;
GRANT INSERT (tenant_id, thread_id, side, body) ON app.message TO app_worker;
GRANT INSERT (tenant_id, application_id, thread_id, about, progress_report_id)
   ON grants.application_message TO app_worker;
GRANT INSERT (tenant_id, message_id, recipient_person_id, template_version_id, carries_text,
              status, error_code, sent_at)
   ON grants.message_notification TO app_worker;
GRANT SELECT, INSERT (tenant_id, thread_id, person_id, token)
   ON grants.message_address TO app_worker;
GRANT SELECT ON grants.message_email, grants.message_email_file TO app_worker;

-- The job that reads replies, as app_mail_log.
GRANT SELECT, UPDATE (message, status, problem, finished_at) ON grants.reply_inbox
   TO app_mail_log;
GRANT SELECT (tenant_id, id, thread_id, person_id) ON grants.message_address TO app_mail_log;
GRANT SELECT (tenant_id, application_id, thread_id, audience_person_id)
   ON grants.application_message TO app_mail_log;
GRANT SELECT (tenant_id, application_id, person_id, ending) ON grants.application_colleague
   TO app_mail_log;
GRANT SELECT (created_by) ON grants.application TO app_mail_log;
GRANT EXECUTE ON FUNCTION grants.works_on_application(uuid, uuid, uuid) TO app_mail_log;
GRANT SELECT (tenant_id, id), INSERT (tenant_id, thread_id, side, body, author_person_id)
   ON app.message TO app_mail_log;
GRANT SELECT (tenant_id, id, thread_id, person_id, header_message_id),
      INSERT (tenant_id, thread_id, person_id, message_id, header_message_id, from_name,
              from_address, state, held_for, body, received_at)
   ON grants.message_email TO app_mail_log;
GRANT INSERT (tenant_id, email_id, position, name, file_id, refusal)
   ON grants.message_email_file TO app_mail_log;

-- The mail log's approved function also takes a reply: a token of 32
-- characters is a reply address, whose tenant must have grants on. Otherwise
-- as migration 0295: no tenant is set, every refusal answers null alike, and
-- it returns no personal value.
GRANT USAGE ON SCHEMA grants TO owner_crm_receive_logged_email;
GRANT SELECT (tenant_id, id, token) ON grants.message_address TO owner_crm_receive_logged_email;
GRANT SELECT (tenant_id, status), INSERT (tenant_id, address_id, message, request_id)
   ON grants.reply_inbox TO owner_crm_receive_logged_email;
ALTER POLICY receive_logged_email_select ON app.tenant_module
  USING (module IN ('crm', 'grants'));
CREATE POLICY receive_logged_email_select ON grants.message_address FOR SELECT
  TO owner_crm_receive_logged_email USING (true);
CREATE POLICY receive_logged_email_select ON grants.reply_inbox FOR SELECT
  TO owner_crm_receive_logged_email USING (status = 'waiting');
CREATE POLICY receive_logged_email_insert ON grants.reply_inbox FOR INSERT
  TO owner_crm_receive_logged_email WITH CHECK (status = 'waiting');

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
  found_address uuid;
  waiting integer;
BEGIN
  IF app.current_tenant_id() IS NOT NULL
     OR receive_logged_email.token IS NULL
     OR receive_logged_email.token !~ '^([a-z2-7]{16}|[a-z2-7]{32})$'
     OR receive_logged_email.message IS NULL
     OR pg_catalog.octet_length(receive_logged_email.message) NOT BETWEEN 1 AND 15728640
     OR receive_logged_email.request_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF pg_catalog.char_length(receive_logged_email.token) = 32 THEN
    SELECT a.tenant_id, a.id INTO found_tenant, found_address
      FROM grants.message_address a
      JOIN app.tenant t ON t.id = a.tenant_id
      JOIN app.tenant_module m ON m.tenant_id = a.tenant_id AND m.module = 'grants'
     WHERE a.token = receive_logged_email.token
       AND t.status = 'active' AND m.enabled;
    IF found_tenant IS NULL THEN
      RETURN NULL;
    END IF;
    SELECT pg_catalog.count(*) INTO waiting
      FROM grants.reply_inbox i
     WHERE i.tenant_id = found_tenant AND i.status = 'waiting';
    IF waiting >= 500 THEN
      RETURN NULL;
    END IF;
    INSERT INTO grants.reply_inbox (tenant_id, address_id, message, request_id)
    VALUES (found_tenant, found_address, receive_logged_email.message,
            receive_logged_email.request_id);
    RETURN found_tenant;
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

-- Erasure, otherwise as migration 0052. A person's conversations are those on
-- their own applications and those with them alone, and they lose their
-- subjects, their words, and who an email was from and what it held. What a
-- colleague wrote on somebody else's application goes with the colleague.
GRANT SELECT (audience_person_id) ON grants.application_message TO owner_app_erase_notes;
GRANT SELECT (author_person_id) ON app.message TO owner_app_erase_notes;
GRANT SELECT (tenant_id, id, subject), UPDATE (subject) ON app.message_thread
   TO owner_app_erase_notes;
GRANT SELECT (tenant_id, id, thread_id, person_id, from_name, from_address, header_message_id,
              body),
      UPDATE (from_name, from_address, header_message_id, body)
   ON grants.message_email TO owner_app_erase_notes;
GRANT SELECT (tenant_id, email_id, name), UPDATE (name) ON grants.message_email_file
   TO owner_app_erase_notes;
GRANT SELECT (tenant_id, id, thread_id, person_id) ON grants.message_address
   TO owner_app_erase_notes;
GRANT SELECT (tenant_id, address_id, status), UPDATE (message, status, problem, finished_at)
   ON grants.reply_inbox TO owner_app_erase_notes;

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
  threads uuid[];
  subjects integer;
  notes integer;
  messages integer;
  notifications integer;
  emails integer;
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

  threads := ARRAY(
    SELECT l.thread_id
      FROM grants.application_message l
      JOIN grants.application a ON a.tenant_id = l.tenant_id AND a.id = l.application_id
     WHERE l.tenant_id = erase_tenant
       AND (a.applicant_person_id = erase_subject_notes.party_id
            OR l.audience_person_id = erase_subject_notes.party_id));

  UPDATE app.message_thread t
     SET subject = 'erased'
   WHERE t.tenant_id = erase_tenant AND t.id = ANY (threads) AND t.subject <> 'erased';
  GET DIAGNOSTICS subjects = ROW_COUNT;

  UPDATE app.message m
     SET body = 'erased'
   WHERE m.tenant_id = erase_tenant AND m.body <> 'erased'
     AND (m.thread_id = ANY (threads) OR m.author_person_id = erase_subject_notes.party_id);
  GET DIAGNOSTICS messages = ROW_COUNT;

  UPDATE grants.message_notification o
     SET recipient_person_id = NULL,
         status = CASE WHEN o.status = 'queued' THEN 'failed' ELSE o.status END,
         error_code = CASE WHEN o.status = 'queued' THEN 'no_address' ELSE o.error_code END
   WHERE o.tenant_id = erase_tenant AND o.recipient_person_id = erase_subject_notes.party_id;
  GET DIAGNOSTICS notifications = ROW_COUNT;

  UPDATE grants.message_email_file f
     SET name = 'erased'
    FROM grants.message_email e
   WHERE f.tenant_id = erase_tenant AND f.name <> 'erased'
     AND e.tenant_id = f.tenant_id AND e.id = f.email_id
     AND (e.thread_id = ANY (threads) OR e.person_id = erase_subject_notes.party_id);
  UPDATE grants.message_email e
     SET from_name = NULL, from_address = 'erased', header_message_id = NULL,
         body = CASE WHEN e.body IS NULL THEN NULL ELSE 'erased' END
   WHERE e.tenant_id = erase_tenant AND e.from_address <> 'erased'
     AND (e.thread_id = ANY (threads) OR e.person_id = erase_subject_notes.party_id);
  GET DIAGNOSTICS emails = ROW_COUNT;
  -- A reply the job has yet to read is never read.
  UPDATE grants.reply_inbox i
     SET message = NULL, status = 'refused', problem = 'erased', finished_at = pg_catalog.now()
    FROM grants.message_address d
   WHERE i.tenant_id = erase_tenant AND i.status = 'waiting'
     AND d.tenant_id = i.tenant_id AND d.id = i.address_id
     AND (d.thread_id = ANY (threads) OR d.person_id = erase_subject_notes.party_id);

  RETURN pg_catalog.jsonb_build_object('app.note', notes, 'app.message', messages,
                                       'app.message_thread', subjects,
                                       'grants.message_notification', notifications,
                                       'grants.message_email', emails);
END
$function$;
RESET ROLE;
REVOKE CREATE ON SCHEMA app FROM owner_app_erase_notes;

-- app.erase_file(), otherwise as migration 0467, learns who an emailed
-- attachment is about, for a restore.
GRANT SELECT (tenant_id, email_id, file_id) ON grants.message_email_file TO owner_app_erase_file;
GRANT SELECT (tenant_id, id, thread_id, person_id) ON grants.message_email
   TO owner_app_erase_file;
GRANT SELECT (tenant_id, thread_id, application_id, audience_person_id)
   ON grants.application_message TO owner_app_erase_file;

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
                                  AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT x.person_id
                                 FROM grants.message_email_file l
                                 JOIN grants.message_email e
                                   ON e.tenant_id = l.tenant_id AND e.id = l.email_id
                                 JOIN grants.application_message c
                                   ON c.tenant_id = e.tenant_id AND c.thread_id = e.thread_id
                                 JOIN grants.application a
                                   ON a.tenant_id = c.tenant_id AND a.id = c.application_id
                                CROSS JOIN LATERAL (VALUES (e.person_id), (c.audience_person_id),
                                                           (a.applicant_person_id)) x (person_id)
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

-- The job that reads a tenant's waiting replies.
SELECT pgboss.create_queue('grants.reply_mail.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('grants.reply_mail',
  '{"policy": "standard", "deadLetter": "grants.reply_mail.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('grants.reply_mail.dead', 'tenant'), ('grants.reply_mail', 'tenant');
