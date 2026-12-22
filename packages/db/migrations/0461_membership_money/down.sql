-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0461, down: remove terms, amounts due, payments and emails, in reverse order. It
-- refuses, before it changes anything, while any of its tables holds a row,
-- as migration 0163's does and for its reasons.

DO $refuse$
DECLARE
  own_table regclass;
BEGIN
  FOREACH own_table IN ARRAY ARRAY[
    'membership.term',
    'membership.charge',
    'membership.payment',
    'membership.notice']::regclass[] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              own_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0461 cannot be rolled back while membership holds rows: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.membership_fan_out', 'platform.membership_fan_out.dead',
                            'membership.daily_scan', 'membership.daily_scan.dead',
                            'membership.notice_send', 'membership.notice_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The membership queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.membership_fan_out', 'platform.membership_fan_out.dead',
               'membership.daily_scan', 'membership.daily_scan.dead',
               'membership.notice_send', 'membership.notice_send.dead');
SELECT pgboss.delete_queue('membership.notice_send');
SELECT pgboss.delete_queue('membership.notice_send.dead');
SELECT pgboss.delete_queue('membership.daily_scan');
SELECT pgboss.delete_queue('membership.daily_scan.dead');
SELECT pgboss.delete_queue('platform.membership_fan_out');
SELECT pgboss.delete_queue('platform.membership_fan_out.dead');

DROP TABLE membership.notice;
DROP TABLE membership.payment;
DROP TABLE membership.charge;
DROP TABLE membership.term;
DROP FUNCTION membership.keep_terms_apart();
