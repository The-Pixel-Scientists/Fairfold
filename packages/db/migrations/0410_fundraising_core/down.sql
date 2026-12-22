-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0410, down: remove the fundraising schema, in reverse order. Dropping
-- it would lose every gift, declaration and claim (switching the tool
-- off, by contrast, keeps them), so this refuses, before it changes anything,
-- while any fundraising table holds a row or its queue holds a job. Row-level security hides every
-- tenant's rows from migrator, but validating a check reads every row
-- whatever the policies. Outside development the rollback for this
-- migration is a restore from backup (ADR 0003). Nothing cascades: while a
-- later migration's objects still refer to these tables, this fails and
-- changes nothing.

DO $refuse$
DECLARE
  fundraising_table regclass;
BEGIN
  FOR fundraising_table IN SELECT c.oid FROM pg_catalog.pg_class c
                      WHERE c.relnamespace = 'fundraising'::regnamespace AND c.relkind = 'r' LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              fundraising_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0410 cannot be rolled back while fundraising holds rows: they would be lost with the schema.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
              WHERE name IN ('fundraising.letter_email', 'fundraising.letter_email.dead')
                AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The queues of migration 0410 hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('fundraising.letter_email', 'fundraising.letter_email.dead');
SELECT pgboss.delete_queue('fundraising.letter_email');
SELECT pgboss.delete_queue('fundraising.letter_email.dead');

DROP TABLE fundraising.ask_task;
DROP TABLE fundraising.letter_gift;
DROP TABLE fundraising.letter;
DROP VIEW fundraising.gift_aid;
DROP TABLE fundraising.claim_line;
DROP TABLE fundraising.claim;
DROP TABLE fundraising.declaration;
DROP TABLE fundraising.gift;
DROP TABLE fundraising.gift_import;
DROP TABLE fundraising.legacy;
DROP TABLE fundraising.promise_date;
DROP TABLE fundraising.promise;
DROP TABLE fundraising.ask;
DROP TABLE fundraising.campaign;
DROP TABLE fundraising.settings;
DROP FUNCTION fundraising.check_campaign_parent();
DROP FUNCTION fundraising.check_claim_draft();
DROP FUNCTION fundraising.check_claim_line();
DROP FUNCTION fundraising.check_gift_change();
DROP SCHEMA fundraising;
