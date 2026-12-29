-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0520, down: only the mail relay's job files an email, as
-- migrations 0295 and 0491 left it. Refused while there are emails that were
-- dropped, which would otherwise pass for ones the relay brought.

-- The checks see every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE crm.logged_email
    ADD CONSTRAINT rollback_plain CHECK (source = 'copied');
  ALTER TABLE crm.logged_email_party
    ADD CONSTRAINT rollback_plain CHECK (role <> 'chosen');
  ALTER TABLE grants.message_email
    ADD CONSTRAINT rollback_plain CHECK (held_for IS NULL OR held_for <> 'dropped');
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0520 cannot be rolled back while there are emails somebody dropped onto a record: they would look as if the mail relay had brought them.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

REVOKE INSERT (tenant_id, email_id, position, name, file_id, refusal)
   ON grants.message_email_file FROM app_api;
DROP POLICY dropped_insert ON grants.message_email_file;
SELECT app.deny_command('grants.message_email_file', 'INSERT');

REVOKE INSERT (tenant_id, thread_id, person_id, message_id, header_message_id, from_name,
               from_address, state, held_for, received_at, decided_by, decided_at)
   ON grants.message_email FROM app_api;
DROP POLICY dropped_insert ON grants.message_email;
SELECT app.deny_command('grants.message_email', 'INSERT');
ALTER TABLE grants.message_email
  DROP CONSTRAINT rollback_plain,
  DROP CONSTRAINT message_email_dropped,
  DROP CONSTRAINT message_email_held_for_check,
  ADD CONSTRAINT message_email_held_for_check CHECK (
    held_for IN ('not_vouched', 'other_sender', 'automatic_reply', 'empty'));

REVOKE INSERT (logged_email_id) ON crm.interaction FROM app_api;

REVOKE INSERT (tenant_id, email_id, position, name, file_id, refusal)
   ON crm.logged_email_file FROM app_api;
DROP POLICY dropped_insert ON crm.logged_email_file;
SELECT app.deny_command('crm.logged_email_file', 'INSERT');

REVOKE INSERT (tenant_id, email_id, party_id, role) ON crm.logged_email_party FROM app_api;
SELECT app.deny_command('crm.logged_email_party', 'INSERT');
ALTER TABLE crm.logged_email_party
  DROP CONSTRAINT rollback_plain,
  DROP CONSTRAINT logged_email_party_role_check,
  ADD CONSTRAINT logged_email_party_role_check CHECK (
    role IN ('from', 'to', 'cc', 'organisation'));

REVOKE INSERT (tenant_id, message_id, logged_by, direction, subject, sent_at, from_name,
               from_address, to_addresses, cc_addresses, body, body_cut, source)
   ON crm.logged_email FROM app_api;
DROP POLICY dropped_insert ON crm.logged_email;
SELECT app.deny_command('crm.logged_email', 'INSERT');
ALTER TABLE crm.logged_email DROP COLUMN source;
