-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0491, down: no shifts, hours, expenses or reminders. All of them
-- are lost. Waiting jobs are lost with their queues, so the rollback stops
-- while any are queued; stop the worker first.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.volunteers_fan_out', 'platform.volunteers_fan_out.dead',
                            'volunteers.reminder_scan', 'volunteers.reminder_scan.dead',
                            'volunteers.reminder_send', 'volunteers.reminder_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The volunteer reminder queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.volunteers_fan_out', 'platform.volunteers_fan_out.dead',
               'volunteers.reminder_scan', 'volunteers.reminder_scan.dead',
               'volunteers.reminder_send', 'volunteers.reminder_send.dead');
SELECT pgboss.delete_queue('volunteers.reminder_send');
SELECT pgboss.delete_queue('volunteers.reminder_send.dead');
SELECT pgboss.delete_queue('volunteers.reminder_scan');
SELECT pgboss.delete_queue('volunteers.reminder_scan.dead');
SELECT pgboss.delete_queue('platform.volunteers_fan_out');
SELECT pgboss.delete_queue('platform.volunteers_fan_out.dead');

DROP TABLE volunteers.reminder;
DROP TABLE volunteers.expense_item;
DROP TABLE volunteers.expense_claim;
DROP TABLE volunteers.hours;
DROP TABLE volunteers.booking;
DROP TABLE volunteers.shift;
DROP FUNCTION volunteers.check_item_change();
DROP FUNCTION volunteers.check_claim_change();
