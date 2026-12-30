-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0589, down: no referee is reminded or told what the project is.
-- Refused while any reference says what the project is, which would be lost.

-- The check sees every row, which a query under forced row security does not.
DO $refuse$
BEGIN
  ALTER TABLE grants.reference ADD CONSTRAINT rollback_empty CHECK (project = '');
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0589 cannot be rolled back while a reference says what the project is: it would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DELETE FROM app.job_queue
 WHERE name IN ('grants.referee_reminder', 'grants.referee_reminder.dead');
SELECT pgboss.delete_queue('grants.referee_reminder');
SELECT pgboss.delete_queue('grants.referee_reminder.dead');

REVOKE SELECT (name, email, status, asked_at, expires_at) ON grants.reference FROM app_worker;
ALTER TABLE grants.reference DROP COLUMN project, DROP COLUMN reminded_at, DROP COLUMN reminder_failed;
