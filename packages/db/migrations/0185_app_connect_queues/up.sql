-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0185, up: the webhooks consumer of the event outbox (ADR 0034)
-- and connect's queues. A consumer code is added by the migration that adds
-- the consumer, so this widens the check on app.event_cursor.consumer; the
-- list is the one in apps/api/src/worker/outbox/consumers.ts.
--
-- outbox.webhooks takes each event from the relay and makes a delivery for
-- every webhook that listens for it. connect.webhook_send makes one attempt
-- at one delivery. platform.connect_fan_out is scheduled daily and sends
-- each tenant a connect.sweep job, which removes access tokens that have
-- run out and delivery log rows past 30 days. Every queue has a dead-letter
-- queue of its kind. Their jobs carry ids only, which the existing
-- classification of pgboss.job covers.

ALTER TABLE app.event_cursor DROP CONSTRAINT event_cursor_consumer_check;
ALTER TABLE app.event_cursor ADD CONSTRAINT event_cursor_consumer_check
  CHECK (consumer IN ('probe', 'webhooks'));

SELECT pgboss.create_queue('outbox.webhooks.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('outbox.webhooks',
  '{"policy": "standard", "deadLetter": "outbox.webhooks.dead"}');
SELECT pgboss.create_queue('connect.webhook_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('connect.webhook_send',
  '{"policy": "standard", "deadLetter": "connect.webhook_send.dead"}');
SELECT pgboss.create_queue('platform.connect_fan_out.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('platform.connect_fan_out',
  '{"policy": "standard", "deadLetter": "platform.connect_fan_out.dead"}');
SELECT pgboss.create_queue('connect.sweep.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('connect.sweep',
  '{"policy": "standard", "deadLetter": "connect.sweep.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('outbox.webhooks.dead', 'tenant'), ('outbox.webhooks', 'tenant'),
         ('connect.webhook_send.dead', 'tenant'), ('connect.webhook_send', 'tenant'),
         ('platform.connect_fan_out.dead', 'platform'), ('platform.connect_fan_out', 'platform'),
         ('connect.sweep.dead', 'tenant'), ('connect.sweep', 'tenant');
