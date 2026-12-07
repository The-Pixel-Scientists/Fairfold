-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0192, up: a round says whether its applicants give a project
-- budget with their application.
--
-- - grants.round.budget_request: `none` (the default, and what every round
--   so far holds), `optional` or `required`. Each funder chooses per round;
--   nothing here names a category or a period.
-- - An applicant's budget is rows of grants.budget_line (migration 0132)
--   holding the planned amount only, written while the application is a
--   draft. The table and its grants do not change: app_api already inserts
--   and deletes its rows, and created_by is the applicant's own membership.

ALTER TABLE grants.round
  ADD COLUMN budget_request text NOT NULL DEFAULT 'none'
    CONSTRAINT round_budget_request CHECK (budget_request IN ('none', 'optional', 'required'));
GRANT INSERT (budget_request), UPDATE (budget_request) ON grants.round TO app_api;
