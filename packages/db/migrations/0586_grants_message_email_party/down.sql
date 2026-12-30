-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0586, down: erasure as migration 0491 left it, and one copy of an
-- email in a conversation. Refused while a conversation holds an email both as
-- it was dropped and as the relay brought it, since one of them would have to go.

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

REVOKE SELECT (id) ON app.message FROM owner_app_erase_notes;
REVOKE SELECT (message_id) ON grants.message_email FROM owner_app_erase_notes;

-- The index sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  DROP INDEX grants.message_email_once;
  CREATE UNIQUE INDEX message_email_once
    ON grants.message_email (tenant_id, thread_id, header_message_id);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Migration 0586 cannot be rolled back while a conversation holds an email twice, once dropped and once as the mail relay brought it.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE SELECT (held_for) ON grants.message_email FROM app_mail_log;
REVOKE INSERT (tenant_id, email_id, party_id, role) ON crm.logged_email_party FROM app_worker;
DROP TABLE grants.message_email_party;
