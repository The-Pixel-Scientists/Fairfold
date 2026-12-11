-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0195, down: no review questions, answers in words or names for
-- a funder's own kinds of review. A stage keeps its kind's key, which the
-- console shows in words again. The rows cannot come back, so outside
-- development the rollback for this migration is a restore from backup.

DROP TABLE grants.review_kind;
DROP TABLE grants.review_answer;
DROP FUNCTION grants.check_review_answer_change();
DROP FUNCTION grants.refuse_erased_review_answer();
DROP TABLE grants.review_question;
