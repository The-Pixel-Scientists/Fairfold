-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0417, up: Recruitment feeds the warehouse. app_warehouse reads
-- the columns the people data contract sends, and the tenant id each table's
-- row-level security checks. A candidate goes as a row with no name and no
-- link to a person: only their vacancy, stage, source and dates. Nothing
-- anyone wrote, no score, no check and no equality answer is ever sent.
GRANT USAGE ON SCHEMA people TO app_warehouse;
GRANT SELECT (tenant_id, id, title, reference, status, posts, contract_id, closes_at, opened_at,
              closed_at, created_at)
  ON people.vacancy TO app_warehouse;
GRANT SELECT (tenant_id, id, name, kind) ON people.stage TO app_warehouse;
GRANT SELECT (tenant_id, id, name) ON people.list_item TO app_warehouse;
GRANT SELECT (tenant_id, id, vacancy_id, source, heard_id, stage_id, applied_at, ended_at)
  ON people.candidate TO app_warehouse;
GRANT SELECT (tenant_id, id, candidate_id, to_stage_id, reason_id, created_at)
  ON people.stage_move TO app_warehouse;
GRANT SELECT (tenant_id, id, vacancy_id, stage_id, starts_at, candidate_id, outcome)
  ON people.slot TO app_warehouse;
GRANT SELECT (tenant_id, id, candidate_id, status, starts_on, answered_at, created_at)
  ON people.offer TO app_warehouse;
