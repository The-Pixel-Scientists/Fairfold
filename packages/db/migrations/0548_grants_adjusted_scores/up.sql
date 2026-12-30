-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0548, up: whether a stage's scores are adjusted for reviewers who
-- mark high or low (ADR 0129).
--
-- Only the choice is stored. The adjustment is worked out from the submitted
-- scores each time they are read, and the scores themselves are never
-- written to, so switching it off leaves nothing behind. Off unless somebody
-- switches it on, which the audit trail and the round's history record.

ALTER TABLE grants.stage ADD COLUMN adjust_scores boolean NOT NULL DEFAULT false;
GRANT UPDATE (adjust_scores) ON grants.stage TO app_api;
