-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0312, down: no scheduled reports. Waiting jobs are lost with
-- their queues, so the rollback stops while any are queued; stop the worker
-- first, so the fan-out sends no more.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.report_fan_out', 'platform.report_fan_out.dead',
                            'insight.report_schedule_scan', 'insight.report_schedule_scan.dead',
                            'insight.report_email_send', 'insight.report_email_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The report schedule queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.report_fan_out', 'platform.report_fan_out.dead',
                'insight.report_schedule_scan', 'insight.report_schedule_scan.dead',
                'insight.report_email_send', 'insight.report_email_send.dead');
SELECT pgboss.delete_queue('insight.report_email_send');
SELECT pgboss.delete_queue('insight.report_email_send.dead');
SELECT pgboss.delete_queue('insight.report_schedule_scan');
SELECT pgboss.delete_queue('insight.report_schedule_scan.dead');
SELECT pgboss.delete_queue('platform.report_fan_out');
SELECT pgboss.delete_queue('platform.report_fan_out.dead');

REVOKE SELECT (tenant_id, id, name) ON app.team FROM app_worker;
REVOKE SELECT (tenant_id, id, team_id, membership_id, removed_at) ON app.team_member FROM app_worker;
DROP TABLE insight.report_email;
DROP TABLE insight.report_schedule;
