-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0522, down: each email is kept once, as migration 0295 left it.
-- Refused while one is kept both ways, for one of the two would have to go.

DO $refuse$
BEGIN
  ALTER TABLE crm.logged_email
    ADD CONSTRAINT logged_email_tenant_id_message_id_key UNIQUE (tenant_id, message_id);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Migration 0522 cannot be rolled back while an email is kept twice, once from the mail relay and once dropped onto a record.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

ALTER TABLE crm.logged_email
  DROP CONSTRAINT logged_email_tenant_id_message_id_source_key;
