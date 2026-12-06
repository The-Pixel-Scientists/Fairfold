-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0131, up: several kinds of review for one application. Each of a
-- round's stages already has its own rubric and its own reviewers; now a
-- stage also says what kind of review it holds (an assessment, due
-- diligence, a peer review, a check that the application is ready for
-- committee, or a closeout review) and, if it has one, the date its
-- reviews are due. An application moved through several stages gets a
-- review of each kind. The kinds copy reviewKinds in
-- modules/grants/src/contracts/programme/lists.ts.

ALTER TABLE grants.stage
  ADD COLUMN review_kind text NOT NULL DEFAULT 'assessment'
    CONSTRAINT stage_review_kind CHECK (review_kind IN
      ('assessment', 'due_diligence', 'peer_review', 'committee_readiness', 'closeout')),
  ADD COLUMN reviews_due_on date;

GRANT INSERT (review_kind, reviews_due_on), UPDATE (review_kind, reviews_due_on)
   ON grants.stage TO app_api;
