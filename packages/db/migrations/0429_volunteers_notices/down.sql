-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0429, down: volunteers are no longer emailed. It refuses, before
-- it changes anything, while the table holds a row or its queue a job, as
-- migration 0163's does and for its reasons.

DO $refuse$
BEGIN
  ALTER TABLE volunteers.notice ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0429 cannot be rolled back while volunteers.notice holds rows: they would be lost with their table.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('volunteers.notice_send', 'volunteers.notice_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The volunteer notice queue holds jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('volunteers.notice_send', 'volunteers.notice_send.dead');
SELECT pgboss.delete_queue('volunteers.notice_send');
SELECT pgboss.delete_queue('volunteers.notice_send.dead');

DROP TABLE volunteers.notice;
ALTER TABLE volunteers.setting DROP COLUMN emails_volunteers;
