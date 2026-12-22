-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0416, down: remove people.clear_candidate() and
-- people.public_vacancies() with every right and policy their owners were
-- given. No row changes. The owner roles stay: the roles script, not a
-- migration, creates and removes roles.

DROP FUNCTION people.clear_candidate(uuid);
DROP FUNCTION people.public_vacancies(text);
DROP POLICY public_vacancies_select ON people.setting;
DROP POLICY public_vacancies_select ON people.list_item;
DROP POLICY public_vacancies_select ON people.wanted_document;
DROP POLICY public_vacancies_select ON people.criterion;
DROP POLICY public_vacancies_select ON people.vacancy;
DROP POLICY public_vacancies_select ON app.tenant_module;
DROP POLICY public_vacancies_select ON app.tenant;
REVOKE SELECT (tenant_id, id, released_at), UPDATE (released_at) ON app.file FROM
  owner_people_clear_candidate;
REVOKE SELECT (tenant_id, id, answers), UPDATE (answers) ON forms.response FROM
  owner_people_clear_candidate;
REVOKE SELECT (tenant_id, candidate_id, note), UPDATE (note) ON people.stage_move FROM
  owner_people_clear_candidate;
REVOKE SELECT (tenant_id, sheet_id, note), UPDATE (note) ON people.score FROM
  owner_people_clear_candidate;
REVOKE SELECT (tenant_id, id, candidate_id, submitted_at, comment), UPDATE (comment) ON
  people.sheet FROM owner_people_clear_candidate;
REVOKE SELECT (tenant_id, candidate_id, status), UPDATE (terms, answer_note, status) ON
  people.offer FROM owner_people_clear_candidate;
REVOKE SELECT (tenant_id, candidate_id, starts_at), UPDATE (candidate_id, booked_at) ON
  people.slot FROM owner_people_clear_candidate;
REVOKE SELECT (tenant_id, candidate_id), DELETE ON people.offer_check FROM
  owner_people_clear_candidate;
REVOKE SELECT (tenant_id, candidate_id), DELETE ON people.document FROM
  owner_people_clear_candidate;
REVOKE SELECT (tenant_id, candidate_id), DELETE ON people.monitoring_response FROM
  owner_people_clear_candidate;
REVOKE SELECT (tenant_id, id, kind) ON people.stage FROM owner_people_clear_candidate;
REVOKE SELECT (tenant_id, keep_months, keep_hired_months) ON people.setting FROM
  owner_people_clear_candidate;
REVOKE SELECT, UPDATE (person_id, response_id, message, note, ended_at, cleared_at) ON
  people.candidate FROM owner_people_clear_candidate;
REVOKE EXECUTE ON FUNCTION app.current_tenant_id(), app.release_file(uuid),
  forms.answers_are_clean(jsonb) FROM owner_people_clear_candidate;
SET LOCAL ROLE owner_party_is_erased;
REVOKE EXECUTE ON FUNCTION party.is_erased(uuid, uuid) FROM owner_people_clear_candidate;
RESET ROLE;
REVOKE USAGE ON SCHEMA app, party, forms, people FROM owner_people_clear_candidate;
REVOKE SELECT (tenant_id, intro) ON people.setting FROM owner_people_public_vacancies;
REVOKE SELECT (tenant_id, id, name, position) ON people.list_item FROM
  owner_people_public_vacancies;
REVOKE SELECT (tenant_id, vacancy_id, item_id) ON people.wanted_document FROM
  owner_people_public_vacancies;
REVOKE SELECT (tenant_id, id, vacancy_id, name, essential, position) ON people.criterion FROM
  owner_people_public_vacancies;
REVOKE SELECT (tenant_id, id, title, reference, summary, description, place, hours, contract_id,
  salary_from_minor, salary_to_minor, currency, salary_per, salary_note, posts, closes_at, status,
  opened_at) ON people.vacancy FROM owner_people_public_vacancies;
REVOKE SELECT (tenant_id, module, enabled) ON app.tenant_module FROM
  owner_people_public_vacancies;
REVOKE SELECT (id, slug, status, timezone) ON app.tenant FROM owner_people_public_vacancies;
REVOKE USAGE ON SCHEMA app, people FROM owner_people_public_vacancies;
