-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0174, up: the engage mailing send queue (ADR 0009, ADR 0033).
--
-- The queue is a tenant queue with a dead-letter queue of the same kind, so
-- migration 0024's trigger holds each job to its transaction's tenant. The
-- job's payload, defined in code, holds a mailing's id only. Each run sends
-- one batch of the mailing's waiting deliveries and asks for another run
-- while any wait, so the policy is standard: a mailing may have a job
-- running and its next one waiting. What became of each delivery is kept on
-- engage.delivery as a state and a code. No grant changes: migration 0173
-- gave app_worker what the job reads and writes.

SELECT pgboss.create_queue('engage.mailing_send.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('engage.mailing_send',
  '{"policy": "standard", "deadLetter": "engage.mailing_send.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('engage.mailing_send.dead', 'tenant'), ('engage.mailing_send', 'tenant');
