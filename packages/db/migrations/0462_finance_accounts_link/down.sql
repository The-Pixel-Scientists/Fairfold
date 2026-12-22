-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0462, down: no link to an accounts package. Dropping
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
    'accounts_link',
    'accounts_item',
    'accounts_mapping',
    'accounts_contact',
    'accounts_record'
  ] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE finance.%I ADD CONSTRAINT rollback_empty CHECK (false)',
                              finance_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0462 cannot be rolled back while its tables hold rows: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
              WHERE name IN ('finance.accounts_work', 'finance.accounts_work.dead', 'finance.accounts_scan', 'finance.accounts_scan.dead', 'platform.finance_fan_out', 'platform.finance_fan_out.dead')
                AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The queues of migration 0462 hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('finance.accounts_work', 'finance.accounts_work.dead', 'finance.accounts_scan', 'finance.accounts_scan.dead', 'platform.finance_fan_out', 'platform.finance_fan_out.dead');
SELECT pgboss.delete_queue('finance.accounts_work');
SELECT pgboss.delete_queue('finance.accounts_work.dead');
SELECT pgboss.delete_queue('finance.accounts_scan');
SELECT pgboss.delete_queue('finance.accounts_scan.dead');
SELECT pgboss.delete_queue('platform.finance_fan_out');
SELECT pgboss.delete_queue('platform.finance_fan_out.dead');

DROP TABLE finance.accounts_record;
DROP TABLE finance.accounts_contact;
DROP TABLE finance.accounts_mapping;
DROP TABLE finance.accounts_item;
DROP TABLE finance.accounts_link;
DROP FUNCTION finance.check_accounts_link_change();
DROP FUNCTION finance.check_accounts_record_change();
