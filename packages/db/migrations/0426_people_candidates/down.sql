-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0426, down: remove the people who applied, in reverse order. It
-- refuses, before it changes anything, while any of its tables holds a row,
-- as migration 0163's does and for its reasons.

DO $refuse$
DECLARE
  own_table regclass;
BEGIN
  FOREACH own_table IN ARRAY ARRAY[
    'people.candidate',
    'people.stage_move',
    'people.sheet',
    'people.score',
    'people.slot',
    'people.offer',
    'people.offer_check',
    'people.document',
    'people.monitoring_response',
    'people.notice']::regclass[] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ADD CONSTRAINT rollback_empty CHECK (false)',
                              own_table);
  END LOOP;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0426 cannot be rolled back while people holds rows: they would be lost with their tables.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.people_fan_out', 'platform.people_fan_out.dead',
                            'people.clear_scan', 'people.clear_scan.dead',
                            'people.notice_send', 'people.notice_send.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The recruitment queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.people_fan_out', 'platform.people_fan_out.dead',
               'people.clear_scan', 'people.clear_scan.dead',
               'people.notice_send', 'people.notice_send.dead');
SELECT pgboss.delete_queue('people.notice_send');
SELECT pgboss.delete_queue('people.notice_send.dead');
SELECT pgboss.delete_queue('people.clear_scan');
SELECT pgboss.delete_queue('people.clear_scan.dead');
SELECT pgboss.delete_queue('platform.people_fan_out');
SELECT pgboss.delete_queue('platform.people_fan_out.dead');

DROP TABLE people.notice;
DROP TABLE people.monitoring_response;
DROP TABLE people.document;
DROP TABLE people.offer_check;
DROP TABLE people.offer;
DROP TABLE people.slot;
DROP TABLE people.score;
DROP TABLE people.sheet;
DROP TABLE people.stage_move;
DROP TABLE people.candidate;
DROP FUNCTION people.keep_document();
DROP FUNCTION people.keep_sent_score();
DROP FUNCTION people.keep_sent_sheet();
DROP FUNCTION people.keep_cleared();
