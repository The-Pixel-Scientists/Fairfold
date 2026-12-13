-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0219, down: remove conflict checking. The organisations
-- decisions are about, the organisation an interest is in, each vote's
-- checked interest and each group's rule are lost; the rest stays.

REVOKE INSERT (conflict_interest_id) ON governance.vote FROM app_api;
DROP INDEX governance.vote_conflict_interest;
ALTER TABLE governance.vote
  DROP CONSTRAINT vote_conflict_interest,
  DROP COLUMN conflict_interest_id;

DROP TABLE governance.decision_subject;

REVOKE INSERT (organisation_id), UPDATE (organisation_id)
    ON governance.declared_interest FROM app_api;
DROP INDEX governance.declared_interest_organisation;
ALTER TABLE governance.declared_interest
  DROP CONSTRAINT declared_interest_organisation,
  DROP COLUMN organisation_id;

REVOKE INSERT (conflict_rule), UPDATE (conflict_rule) ON governance.board FROM app_api;
ALTER TABLE governance.board DROP COLUMN conflict_rule;
