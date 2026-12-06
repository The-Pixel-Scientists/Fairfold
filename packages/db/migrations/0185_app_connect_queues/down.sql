-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0185, down: remove connect's queues and the webhooks consumer.
-- It refuses while any of the queues holds a job that has not finished, or
-- a tenant has a cursor for the consumer.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('outbox.webhooks', 'outbox.webhooks.dead',
                            'connect.webhook_send', 'connect.webhook_send.dead',
                            'platform.connect_fan_out', 'platform.connect_fan_out.dead',
                            'connect.sweep', 'connect.sweep.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The connect queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

-- Row-level security hides every tenant's cursors from migrator, so this
-- cannot look for a webhooks cursor first, but adding a check reads every
-- row whatever the policies. The restore runs in a block that turns the
-- check's violation into a clear error, and the rollback then changes
-- nothing (ADR 0003).
DO $restore$
BEGIN
  ALTER TABLE app.event_cursor DROP CONSTRAINT event_cursor_consumer_check;
  ALTER TABLE app.event_cursor ADD CONSTRAINT event_cursor_consumer_check
    CHECK (consumer IN ('probe'));
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0185 cannot be rolled back: a tenant still has a cursor for the webhooks consumer.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$restore$;

DELETE FROM app.job_queue
 WHERE name IN ('outbox.webhooks', 'outbox.webhooks.dead',
                'connect.webhook_send', 'connect.webhook_send.dead',
                'platform.connect_fan_out', 'platform.connect_fan_out.dead',
                'connect.sweep', 'connect.sweep.dead');
SELECT pgboss.delete_queue('connect.sweep');
SELECT pgboss.delete_queue('connect.sweep.dead');
SELECT pgboss.delete_queue('platform.connect_fan_out');
SELECT pgboss.delete_queue('platform.connect_fan_out.dead');
SELECT pgboss.delete_queue('connect.webhook_send');
SELECT pgboss.delete_queue('connect.webhook_send.dead');
SELECT pgboss.delete_queue('outbox.webhooks');
SELECT pgboss.delete_queue('outbox.webhooks.dead');
