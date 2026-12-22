-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0553, down: remove the Organisation Profile's tables and queues.
--
-- Row-level security hides every tenant's rows from migrator, so this cannot
-- look for rows first, but adding a check reads every row whatever the
-- policies. It refuses while a table holds a row, and the rollback then
-- changes nothing. Restore the backup taken before the rollback instead
-- (ADR 0003). It also stops while a reminder job is queued; stop the worker
-- first, so the fan-out sends no more.

DO $refuse$
BEGIN
  ALTER TABLE passport.document_kind ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE passport.profile ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE passport.extra_detail ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE passport.profile_person ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE passport.profile_year ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE passport.bank_evidence ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0553 cannot be rolled back while an organisation profile is kept: it would be lost with the tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.passport_fan_out', 'platform.passport_fan_out.dead',
                            'passport.document_reminder_scan',
                            'passport.document_reminder_scan.dead',
                            'passport.document_reminder_send',
                            'passport.document_reminder_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The document reminder queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.passport_fan_out', 'platform.passport_fan_out.dead',
                'passport.document_reminder_scan', 'passport.document_reminder_scan.dead',
                'passport.document_reminder_send', 'passport.document_reminder_send.dead');
SELECT pgboss.delete_queue('passport.document_reminder_send');
SELECT pgboss.delete_queue('passport.document_reminder_send.dead');
SELECT pgboss.delete_queue('passport.document_reminder_scan');
SELECT pgboss.delete_queue('passport.document_reminder_scan.dead');
SELECT pgboss.delete_queue('platform.passport_fan_out');
SELECT pgboss.delete_queue('platform.passport_fan_out.dead');

DROP TABLE passport.document_reminder;
DROP TABLE passport.bank_evidence;
DROP TABLE passport.profile_year;
DROP TABLE passport.document_version;
DROP FUNCTION passport.link_file();
DROP TABLE passport.document;
DROP TABLE passport.profile_person;
DROP TABLE passport.extra_detail;
DROP TABLE passport.profile;
DROP TABLE passport.document_kind;
DROP SCHEMA passport;
