-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0406, down: remove shifts, hours, expenses and reminders. It
-- refuses, before it changes anything, while any of those tables holds a
-- row, as migration 0163's does. Waiting jobs go with their queues, so it
-- stops while any are queued too; stop the worker first.

DO $refuse$
DECLARE
  volunteers_table regclass;
BEGIN
  FOR volunteers_table IN SELECT c.oid FROM pg_catalog.pg_class c
                           WHERE c.relnamespace = 'volunteers'::regnamespace
                             AND c.relkind = 'r'
                             AND c.relname IN ('shift', 'booking', 'hours', 'expense_claim',
                                               'expense_item', 'reminder') LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              volunteers_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0406 cannot be rolled back while volunteers holds work: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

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
