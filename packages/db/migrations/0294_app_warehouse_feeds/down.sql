-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0294, down: remove warehouse feeds, their runs and queues, and
-- app_warehouse's rights. The roles script keeps the role itself. It
-- refuses while any of the queues holds a job that has not finished.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.warehouse_fan_out', 'platform.warehouse_fan_out.dead',
                            'platform.warehouse_scan', 'platform.warehouse_scan.dead',
                            'platform.warehouse_feed', 'platform.warehouse_feed.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The warehouse feed queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.warehouse_fan_out', 'platform.warehouse_fan_out.dead',
                'platform.warehouse_scan', 'platform.warehouse_scan.dead',
                'platform.warehouse_feed', 'platform.warehouse_feed.dead');
SELECT pgboss.delete_queue('platform.warehouse_feed');
SELECT pgboss.delete_queue('platform.warehouse_feed.dead');
SELECT pgboss.delete_queue('platform.warehouse_scan');
SELECT pgboss.delete_queue('platform.warehouse_scan.dead');
SELECT pgboss.delete_queue('platform.warehouse_fan_out');
SELECT pgboss.delete_queue('platform.warehouse_fan_out.dead');

REVOKE SELECT ON
  party.party, party.organisation, party.organisation_identifier, party.person,
  grants.programme, grants.round, grants.application, grants.application_country,
  grants.assignment, grants.score, grants.rubric_criterion, grants.decision,
  grants.budget_line, grants.payment, grants.agreement, grants.award_condition,
  grants.variation, grants.closeout,
  forms.form, forms.form_version, forms.response,
  impact.framework, impact.outcome, impact.indicator, impact.target, impact.result,
  finance.payment_request, finance.payment_run, finance.payment_run_item
  FROM app_warehouse;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id() FROM app_warehouse;
REVOKE SELECT (id, timezone, fiscal_year_start_month) ON app.tenant FROM app_warehouse;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM app_warehouse;
REVOKE USAGE ON SCHEMA app, party, grants, forms, impact, finance FROM app_warehouse;

DROP TABLE app.warehouse_run;
DROP FUNCTION app.keep_warehouse_run();
DROP TABLE app.warehouse_feed;
