-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0437, down: no emergency access functions, reviews or alerts.
-- Reviews and alerts are part of the record of who opened what, so this
-- refuses, before it changes anything, while there are any, or while an
-- audit event names a restrictable record. Row-level security hides every
-- tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Waiting jobs are lost with their queues: stop the
-- worker first. Outside development the rollback is a restore from backup
-- (ADR 0003).

DO $refuse$
BEGIN
  ALTER TABLE app.break_glass_review ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE app.access_alert ADD CONSTRAINT rollback_empty CHECK (false);
  ALTER TABLE app.audit_event ADD CONSTRAINT rollback_empty CHECK (reach_record_id IS NULL);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0437 cannot be rolled back while emergency access has been used: its record would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.access_alert_scan',
                            'platform.access_alert_scan.dead',
                            'platform.access_alert_send',
                            'platform.access_alert_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The access alert queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.access_alert_scan', 'platform.access_alert_scan.dead',
                'platform.access_alert_send', 'platform.access_alert_send.dead');
SELECT pgboss.delete_queue('platform.access_alert_send');
SELECT pgboss.delete_queue('platform.access_alert_send.dead');
SELECT pgboss.delete_queue('platform.access_alert_scan');
SELECT pgboss.delete_queue('platform.access_alert_scan.dead');

ALTER TABLE app.tenant_role DROP CONSTRAINT tenant_role_key_not_fixed;
ALTER TABLE app.tenant_role ADD CONSTRAINT tenant_role_key_not_fixed
  CHECK (key NOT IN ('tenant_admin', 'data_protection_lead', 'applicant', 'trustee'));

DROP FUNCTION app.break_glass_reads(uuid);
REVOKE ALL ON app.membership, app.break_glass, app.audit_event FROM owner_app_break_glass_reads;
REVOKE ALL ON FUNCTION app.current_tenant_id(), app.current_membership_id()
  FROM owner_app_break_glass_reads;
REVOKE ALL ON SCHEMA app FROM owner_app_break_glass_reads;
DROP FUNCTION app.open_break_glass(uuid, text, uuid, uuid, text, bytea, uuid, uuid[]);
DROP POLICY open_break_glass_select ON auth.session;
REVOKE ALL ON auth.session, app.membership, app.break_glass, app.retention_policy,
  app.audit_event, app.access_alert FROM owner_app_open_break_glass;
REVOKE ALL ON FUNCTION app.current_tenant_id(), app.current_membership_id()
  FROM owner_app_open_break_glass;
REVOKE ALL ON SCHEMA app, auth FROM owner_app_open_break_glass;

DROP TABLE app.access_alert;
DROP TABLE app.break_glass_review;
DROP FUNCTION app.set_break_glass_review();
DROP INDEX app.audit_event_reach;
ALTER TABLE app.audit_event DROP COLUMN reach_record_type, DROP COLUMN reach_record_id;
DROP FUNCTION app.enable_reach_rls(regclass, regprocedure, text);
