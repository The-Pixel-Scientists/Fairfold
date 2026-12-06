-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0133, down: no progress reports, the ladder's days leave the
-- round, and a stage's kind of review is one of the five again. A stage
-- holding any other kind stops this, as it should: change it first.

DROP TABLE grants.progress_report;

ALTER TABLE grants.stage
  DROP CONSTRAINT stage_review_kind,
  ADD CONSTRAINT stage_review_kind CHECK (review_kind IN
    ('assessment', 'due_diligence', 'peer_review', 'committee_readiness', 'closeout'));

REVOKE INSERT (report_due_soon_days, report_escalate_after_days),
       UPDATE (report_due_soon_days, report_escalate_after_days)
    ON grants.round FROM app_api;
ALTER TABLE grants.round
  DROP COLUMN report_due_soon_days,
  DROP COLUMN report_escalate_after_days;
