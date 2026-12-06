-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0174, down: remove the engage mailing send queue. Waiting jobs
-- would be lost with their queues, leaving mailings queued for ever, so
-- this refuses, before it changes anything, while any job waits, even one
-- that row-level security hides from migrator. Outside development the
-- rollback is a restore from backup (ADR 0003).

DO $jobs$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('engage.mailing_send', 'engage.mailing_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The engage mailing send queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$jobs$;

DELETE FROM app.job_queue WHERE name IN ('engage.mailing_send', 'engage.mailing_send.dead');
SELECT pgboss.delete_queue('engage.mailing_send');
SELECT pgboss.delete_queue('engage.mailing_send.dead');
