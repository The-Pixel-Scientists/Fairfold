-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0494, down: remove the appointment reminders, both agreements to
-- them, and what the worker could see. Who agreed is lost, so nobody is
-- emailed after a second upgrade until they are asked again. It stops while
-- a reminder job is queued; stop the worker first, so the fan-out sends no
-- more.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('cases.reminder_scan', 'cases.reminder_scan.dead',
                            'cases.reminder_send', 'cases.reminder_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The appointment reminder queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('cases.reminder_scan', 'cases.reminder_scan.dead',
                'cases.reminder_send', 'cases.reminder_send.dead');
SELECT pgboss.delete_queue('cases.reminder_send');
SELECT pgboss.delete_queue('cases.reminder_send.dead');
SELECT pgboss.delete_queue('cases.reminder_scan');
SELECT pgboss.delete_queue('cases.reminder_scan.dead');

DROP TABLE cases.appointment_reminder;

REVOKE SELECT (tenant_id, id, case_id, starts_at, state) ON cases.appointment FROM app_worker;
REVOKE SELECT (tenant_id, id, client_id, service_id, closed_on, erased_at)
   ON cases."case" FROM app_worker;
REVOKE SELECT (tenant_id, id, email, email_reminders, person_id, erased_at)
   ON cases.client FROM app_worker;
REVOKE SELECT (tenant_id, id, reminder_days) ON cases.service FROM app_worker;

DROP POLICY reach_select_worker ON cases.appointment;
ALTER POLICY reach_select ON cases.appointment TO app_api, app_worker, app_operator;
DROP POLICY reach_select_worker ON cases."case";
ALTER POLICY reach_select ON cases."case" TO app_api, app_worker, app_operator;
DROP POLICY reach_select_worker ON cases.client;
ALTER POLICY reach_select ON cases.client TO app_api, app_worker, app_operator;

DROP INDEX cases.appointment_ahead;
ALTER TABLE cases.appointment DROP CONSTRAINT appointment_of_case;
DROP TRIGGER end_reminders ON cases.client;
DROP FUNCTION cases.end_reminders();
ALTER TABLE cases.client DROP CONSTRAINT client_reminders, DROP COLUMN email_reminders;
ALTER TABLE cases.service DROP COLUMN reminder_days;
