-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0410, down: no money owed. Dropping
-- the tables would lose their rows, so this refuses, before it changes
-- anything, while any of them holds one, and while its queues hold jobs.
-- Row-level security hides every tenant's rows from migrator, but
-- validating a check reads every row whatever the policies. Outside
-- development the rollback is a restore from backup (ADR 0003).

DO $refuse$
DECLARE
  finance_table text;
BEGIN
  FOREACH finance_table IN ARRAY ARRAY[
    'owed_settings',
    'owed',
    'owed_plan',
    'owed_due',
    'owed_receipt',
    'owed_write_off',
    'owed_chase',
    'owed_task'
  ] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE finance.%I ADD CONSTRAINT rollback_empty CHECK (false)',
                              finance_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0410 cannot be rolled back while its tables hold rows: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
              WHERE name IN ('finance.owed_email', 'finance.owed_email.dead')
                AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The queues of migration 0410 hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('finance.owed_email', 'finance.owed_email.dead');
SELECT pgboss.delete_queue('finance.owed_email');
SELECT pgboss.delete_queue('finance.owed_email.dead');

DROP TABLE finance.owed_task;
DROP TABLE finance.owed_chase;
DROP TABLE finance.owed_write_off;
DROP TABLE finance.owed_receipt;
DROP TABLE finance.owed_due;
DROP TABLE finance.owed_plan;
DROP TABLE finance.owed;
DROP TABLE finance.owed_settings;
DROP FUNCTION finance.check_owed_plan();
DROP FUNCTION finance.check_owed_receipt();
DROP FUNCTION finance.check_owed_write_off_change();
DROP FUNCTION finance.check_owed_change();
