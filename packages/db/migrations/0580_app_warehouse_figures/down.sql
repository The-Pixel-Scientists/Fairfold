-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0580, down: remove figures from a funder's warehouse, with the
-- sources they came from and the history of reads. The figures themselves
-- are still in the funder's warehouse; its sources have to be set up again
-- after a second upgrade. It stops while a read is queued: stop the worker
-- first, so the scan asks for no more.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('platform.warehouse_read', 'platform.warehouse_read.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The warehouse read queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('platform.warehouse_read', 'platform.warehouse_read.dead');
SELECT pgboss.delete_queue('platform.warehouse_read');
SELECT pgboss.delete_queue('platform.warehouse_read.dead');

DROP TABLE app.warehouse_figure;
DROP TABLE app.warehouse_read;
DROP TABLE app.warehouse_source;
