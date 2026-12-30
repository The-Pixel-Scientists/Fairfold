-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0547, down: no description of each score, and a rubric that can
-- change after reviews are in. Every description written is lost.

DROP INDEX grants.assignment_stage;
DROP TRIGGER check_rubric_unused_update ON grants.rubric_criterion;
DROP TRIGGER check_rubric_unused_delete ON grants.rubric_criterion;
DROP TRIGGER check_rubric_unused_insert ON grants.rubric_criterion;
DROP FUNCTION grants.check_rubric_unused();
ALTER TABLE grants.rubric_criterion DROP COLUMN score_words;
