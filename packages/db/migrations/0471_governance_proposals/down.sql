-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0471, down: drops proposals, with their answers, comments and
-- emails. It refuses, changing nothing, while there is a proposal or an email
-- about one is queued. Row-level security hides rows from migrator, but
-- validating a check reads every row.

DO $refuse$
BEGIN
  ALTER TABLE governance.proposal ADD CONSTRAINT rollback_empty CHECK (false);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'Migration 0471 cannot be rolled back while there are proposals: they would be lost.'
    USING HINT = 'Restore the database backup taken before the rollback, as ADR 0003 sets out.';
END
$refuse$;

DO $check$
BEGIN
  IF EXISTS (SELECT FROM pgboss.job
             WHERE name IN ('governance.proposal_email', 'governance.proposal_email.dead')
               AND state IN ('created', 'retry', 'active')) THEN
    RAISE EXCEPTION 'The proposal email queues hold jobs. Let the worker finish them before this rollback.';
  END IF;
END
$check$;

DELETE FROM app.job_queue
 WHERE name IN ('governance.proposal_email', 'governance.proposal_email.dead');
SELECT pgboss.delete_queue('governance.proposal_email');
SELECT pgboss.delete_queue('governance.proposal_email.dead');

REVOKE SELECT (tenant_id, id, name, archived_at) ON governance.board FROM app_worker;
DROP TABLE governance.proposal_comment;
DROP TABLE governance.proposal_answer;
DROP TABLE governance.proposal_subject;
DROP TABLE governance.proposal;
DROP FUNCTION governance.refuse_settled_proposal();
