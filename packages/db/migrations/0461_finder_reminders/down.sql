-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0461, down: remove the bid reminders, their queues and the days
-- they go by. The rows only record which emails went, and an organisation's
-- own days for them, so they go without a refusal. It stops while a reminder
-- job is queued; stop the worker first, so the fan-out sends no more.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.finder_fan_out', 'platform.finder_fan_out.dead',
                            'finder.reminder_scan', 'finder.reminder_scan.dead',
                            'finder.reminder_send', 'finder.reminder_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The bid reminder queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.finder_fan_out', 'platform.finder_fan_out.dead',
                'finder.reminder_scan', 'finder.reminder_scan.dead',
                'finder.reminder_send', 'finder.reminder_send.dead');
SELECT pgboss.delete_queue('finder.reminder_send');
SELECT pgboss.delete_queue('finder.reminder_send.dead');
SELECT pgboss.delete_queue('finder.reminder_scan');
SELECT pgboss.delete_queue('finder.reminder_scan.dead');
SELECT pgboss.delete_queue('platform.finder_fan_out');
SELECT pgboss.delete_queue('platform.finder_fan_out.dead');

DROP TABLE finder.reminder;
ALTER TABLE finder.setting
  DROP CONSTRAINT setting_reminders,
  DROP COLUMN remind_again_days,
  DROP COLUMN remind_days;
