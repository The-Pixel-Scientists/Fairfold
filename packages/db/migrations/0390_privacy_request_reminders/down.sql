-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0390, down: no emailed rights request reminders. Waiting jobs are
-- lost with their queues, so the rollback stops while any are queued; stop
-- the worker first, so the fan-out sends no more.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.privacy_fan_out', 'platform.privacy_fan_out.dead',
                            'privacy.request_reminder_scan', 'privacy.request_reminder_scan.dead',
                            'privacy.request_reminder_send', 'privacy.request_reminder_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The rights request reminder queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.privacy_fan_out', 'platform.privacy_fan_out.dead',
                'privacy.request_reminder_scan', 'privacy.request_reminder_scan.dead',
                'privacy.request_reminder_send', 'privacy.request_reminder_send.dead');
SELECT pgboss.delete_queue('privacy.request_reminder_send');
SELECT pgboss.delete_queue('privacy.request_reminder_send.dead');
SELECT pgboss.delete_queue('privacy.request_reminder_scan');
SELECT pgboss.delete_queue('privacy.request_reminder_scan.dead');
SELECT pgboss.delete_queue('platform.privacy_fan_out');
SELECT pgboss.delete_queue('platform.privacy_fan_out.dead');

DROP TABLE privacy.request_reminder;
