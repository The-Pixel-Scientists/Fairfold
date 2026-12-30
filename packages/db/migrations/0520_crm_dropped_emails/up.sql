-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0520, up: emails a member of the team drops onto a record, a
-- grant or a conversation (ADR 0110). Until now only the job that reads the
-- mail relay's messages, app_mail_log, could file an email. A dropped one
-- comes from a signed-in member instead, so the API files it, in that
-- member's request, in the same tables.
--
-- Nobody vouches for who sent a dropped email: it is a file, which anyone
-- could have written. So the tables say how each email came, and the API may
-- write only the kind that says it was dropped, and by whom. It still cannot
-- write one that looks as if the relay had brought it.
--
-- - crm.logged_email gains `source`: `copied` to the logging address, or
--   `dropped`. crm.logged_email_party gains a role for somebody the member
--   chose, whose address is not in the email.
-- - grants.message_email may be `dropped`: a message in a conversation,
--   added by the member who dropped it, as a held one is by whoever adds it.

ALTER TABLE crm.logged_email
  ADD COLUMN source text NOT NULL DEFAULT 'copied'
    CONSTRAINT logged_email_source CHECK (source IN ('copied', 'dropped'));

ALTER TABLE crm.logged_email_party
  DROP CONSTRAINT logged_email_party_role_check,
  ADD CONSTRAINT logged_email_party_role_check CHECK (
    role IN ('from', 'to', 'cc', 'organisation', 'chosen'));

DROP POLICY deny_insert ON crm.logged_email;
CREATE POLICY dropped_insert ON crm.logged_email AS RESTRICTIVE FOR INSERT
  TO app_api WITH CHECK (source = 'dropped');
GRANT INSERT (tenant_id, message_id, logged_by, direction, subject, sent_at, from_name,
              from_address, to_addresses, cc_addresses, body, body_cut, source)
   ON crm.logged_email TO app_api;

-- An email that is filed already gains the people it is dropped on, however
-- it first came.
DROP POLICY deny_insert ON crm.logged_email_party;
GRANT INSERT (tenant_id, email_id, party_id, role) ON crm.logged_email_party TO app_api;

DROP POLICY deny_insert ON crm.logged_email_file;
CREATE POLICY dropped_insert ON crm.logged_email_file AS RESTRICTIVE FOR INSERT
  TO app_api WITH CHECK (EXISTS (
    SELECT FROM crm.logged_email e
     WHERE e.tenant_id = logged_email_file.tenant_id AND e.id = logged_email_file.email_id
       AND e.source = 'dropped'));
GRANT INSERT (tenant_id, email_id, position, name, file_id, refusal)
   ON crm.logged_email_file TO app_api;

GRANT INSERT (logged_email_id) ON crm.interaction TO app_api;

ALTER TABLE grants.message_email
  DROP CONSTRAINT message_email_held_for_check,
  ADD CONSTRAINT message_email_held_for_check CHECK (
    held_for IN ('not_vouched', 'other_sender', 'automatic_reply', 'empty', 'dropped')),
  -- The member who dropped it has decided already, so it never waits.
  ADD CONSTRAINT message_email_dropped CHECK (held_for <> 'dropped' OR state = 'added');

DROP POLICY deny_insert ON grants.message_email;
CREATE POLICY dropped_insert ON grants.message_email AS RESTRICTIVE FOR INSERT
  TO app_api WITH CHECK (held_for IS NOT NULL AND held_for = 'dropped');
GRANT INSERT (tenant_id, thread_id, person_id, message_id, header_message_id, from_name,
              from_address, state, held_for, received_at, decided_by, decided_at)
   ON grants.message_email TO app_api;

DROP POLICY deny_insert ON grants.message_email_file;
CREATE POLICY dropped_insert ON grants.message_email_file AS RESTRICTIVE FOR INSERT
  TO app_api WITH CHECK (EXISTS (
    SELECT FROM grants.message_email e
     WHERE e.tenant_id = message_email_file.tenant_id AND e.id = message_email_file.email_id
       AND e.held_for = 'dropped'));
GRANT INSERT (tenant_id, email_id, position, name, file_id, refusal)
   ON grants.message_email_file TO app_api;
