-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0481, up: an email about a comment on a meeting's papers or on a
-- proposal (ADR 0091). A trustee's question reaches the staff who run the
-- meetings, and an answer from staff reaches whoever asked. Each job names
-- the record and one reader. The worker reads the rest again as it sends,
-- so it may now read which group a meeting belongs to, its day and whether
-- it still takes comments, and never its minutes.

GRANT SELECT (tenant_id, id, board_id, held_on, status, minutes_approved_at)
   ON governance.meeting TO app_worker;

SELECT pgboss.create_queue('governance.comment_email.dead', '{"policy": "standard"}');
SELECT pgboss.create_queue('governance.comment_email',
  '{"policy": "exclusive", "deadLetter": "governance.comment_email.dead"}');
INSERT INTO app.job_queue (name, kind)
  VALUES ('governance.comment_email.dead', 'tenant'), ('governance.comment_email', 'tenant');
