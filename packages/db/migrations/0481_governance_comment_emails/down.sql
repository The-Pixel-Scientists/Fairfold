-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0481, down: drops the emails about comments. It refuses,
-- changing nothing, while one is queued.

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('governance.comment_email', 'governance.comment_email.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The comment email queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('governance.comment_email', 'governance.comment_email.dead');
SELECT pgboss.delete_queue('governance.comment_email');
SELECT pgboss.delete_queue('governance.comment_email.dead');

REVOKE SELECT (tenant_id, id, board_id, held_on, status, minutes_approved_at)
    ON governance.meeting FROM app_worker;
