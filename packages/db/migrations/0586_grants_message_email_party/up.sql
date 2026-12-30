-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0586, up: who the emails kept in Fairfold are about (ADR 0110).
--
-- - grants.message_email_party: everybody in the records, besides the person
--   it is filed under, whose address an email in a conversation carries.
--   Erasure and subject access follow it, as they follow
--   crm.logged_email_party for an email on a record.
-- - The worker may link an email to somebody it is erasing: a person added to
--   the records after the email was kept is in it all the same.
-- - An email the relay brings is kept beside a copy somebody dropped before
--   it came. Nobody vouches for the dropped one, so it never stands in the
--   way of the other. Migration 0522 did the same for a record's emails.

CREATE TABLE grants.message_email_party (
  tenant_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  email_id uuid NOT NULL,
  person_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, email_id, person_id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, email_id) REFERENCES grants.message_email (tenant_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, person_id) REFERENCES party.person (tenant_id, id) ON DELETE RESTRICT
);
SELECT app.enable_tenant_rls('grants.message_email_party');
SELECT app.deny_command('grants.message_email_party', 'DELETE');
CREATE INDEX message_email_party_person ON grants.message_email_party (tenant_id, person_id);
CREATE TRIGGER refuse_erased_party BEFORE INSERT OR UPDATE OF person_id
  ON grants.message_email_party
  FOR EACH ROW EXECUTE FUNCTION party.refuse_erased_party('person_id');

-- The API links whom a dropped email names, and a merge moves the link. The
-- mail job links whoever a held reply is from, and the worker whoever it erases.
GRANT SELECT, INSERT (tenant_id, email_id, person_id), UPDATE (person_id)
   ON grants.message_email_party TO app_api;
GRANT INSERT (tenant_id, email_id, person_id) ON grants.message_email_party TO app_mail_log;
GRANT SELECT, INSERT (tenant_id, email_id, person_id) ON grants.message_email_party TO app_worker;
GRANT INSERT (tenant_id, email_id, party_id, role) ON crm.logged_email_party TO app_worker;
GRANT SELECT (held_for) ON grants.message_email TO app_mail_log;

DROP INDEX grants.message_email_once;
CREATE UNIQUE INDEX message_email_once ON grants.message_email
  (tenant_id, thread_id, header_message_id, (held_for IS NOT DISTINCT FROM 'dropped'));

-- app.erase_subject_notes(), otherwise as migration 0491, reaches those emails
-- and the messages they became.
GRANT SELECT (tenant_id, email_id, person_id) ON grants.message_email_party
   TO owner_app_erase_notes, owner_app_erase_file;
GRANT SELECT (message_id) ON grants.message_email TO owner_app_erase_notes;
GRANT SELECT (id) ON app.message TO owner_app_erase_notes;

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
  named_in uuid[];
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
  -- Emails on somebody else's conversation that the party is in.
  named_in := ARRAY(
    SELECT p.email_id FROM grants.message_email_party p
     WHERE p.tenant_id = erase_tenant AND p.person_id = erase_subject_notes.party_id);

  UPDATE app.message_thread t
     SET subject = 'erased'
   WHERE t.tenant_id = erase_tenant AND t.id = ANY (threads) AND t.subject <> 'erased';
  GET DIAGNOSTICS subjects = ROW_COUNT;

  UPDATE app.message m
     SET body = 'erased'
   WHERE m.tenant_id = erase_tenant AND m.body <> 'erased'
     AND (m.thread_id = ANY (threads) OR m.author_person_id = erase_subject_notes.party_id
          OR m.id IN (SELECT e.message_id FROM grants.message_email e
                       WHERE e.tenant_id = erase_tenant AND e.id = ANY (named_in)));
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
     AND (e.thread_id = ANY (threads) OR e.person_id = erase_subject_notes.party_id
          OR e.id = ANY (named_in));
  UPDATE grants.message_email e
     SET from_name = NULL, from_address = 'erased', header_message_id = NULL,
         body = CASE WHEN e.body IS NULL THEN NULL ELSE 'erased' END
   WHERE e.tenant_id = erase_tenant AND e.from_address <> 'erased'
     AND (e.thread_id = ANY (threads) OR e.person_id = erase_subject_notes.party_id
          OR e.id = ANY (named_in));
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

-- app.erase_file(), otherwise as migration 0491, learns the same of their
-- attachments, for a restore.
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
                                  AND l.file_id = erase_file.file_id
                                UNION ALL
                               SELECT about.person_id
                                 FROM grants.message_email_file l
                                 JOIN grants.message_email_party about
                                   ON about.tenant_id = l.tenant_id AND about.email_id = l.email_id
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
