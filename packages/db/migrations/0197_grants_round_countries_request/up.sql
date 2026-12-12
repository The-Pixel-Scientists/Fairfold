-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0197, up: a round says whether its applicants give the countries
-- where their work happens and whose people benefit.
--
-- - grants.round.countries_request: `none` (the default, and what every round
--   so far holds), `optional` or `required`, as budget_request is. Each
--   funder chooses per round.
-- - An applicant's countries are rows of grants.application_country
--   (migration 0196), written while the application is a draft. app_api
--   already inserts and deletes them, and created_by is the applicant's own
--   membership.

ALTER TABLE grants.round
  ADD COLUMN countries_request text NOT NULL DEFAULT 'none'
    CONSTRAINT round_countries_request
      CHECK (countries_request IN ('none', 'optional', 'required'));
GRANT INSERT (countries_request), UPDATE (countries_request) ON grants.round TO app_api;
