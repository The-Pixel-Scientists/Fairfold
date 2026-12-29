-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0556, up: the warehouse reader is granted the columns each feed
-- reads, table by table, as newer feeds already are.
--
-- Migration 0294 let app_warehouse read the 29 tables the first feeds were
-- built from as whole tables. Every table added to a feed since then has
-- been granted by column. These 29 now follow the same rule: for each one,
-- the columns named below are the ones its feed reads to publish, join,
-- filter and order by (modules' warehouse.ts readers, grants' own fields,
-- forms' answers and the day Payments paid an instalment), and no others.
--
-- A JSON column stays where a feed publishes from it the fields a funder
-- has classified public or internal, and only those: custom on
-- party.organisation and grants.application, and answers on
-- forms.response, with definition on forms.form_version, which says how
-- each question is classified.
--
-- No row is read or changed by this migration: it changes only what the
-- role may read. Row-level security is as it was. A release whose feed
-- reads a column not named here adds it in its own migration, and a test
-- in packages/db/test/app/warehouse-feed.test.ts holds the role to grants
-- by column.

REVOKE SELECT ON
  party.party, party.organisation, party.organisation_identifier, party.person,
  grants.programme, grants.round, grants.application, grants.application_country,
  grants.assignment, grants.score, grants.rubric_criterion, grants.decision,
  grants.budget_line, grants.payment, grants.agreement, grants.award_condition,
  grants.variation, grants.closeout,
  forms.form, forms.form_version, forms.response,
  impact.framework, impact.outcome, impact.indicator, impact.target, impact.result,
  finance.payment_request, finance.payment_run, finance.payment_run_item
  FROM app_warehouse;

GRANT SELECT (id, status)
  ON party.party TO app_warehouse;
GRANT SELECT (id, name, legal_form, website, created_at, custom)
  ON party.organisation TO app_warehouse;
GRANT SELECT (id, organisation_id, scheme, identifier, verified_at)
  ON party.organisation_identifier TO app_warehouse;
GRANT SELECT (id, created_at)
  ON party.person TO app_warehouse;
GRANT SELECT (id, title, summary, status, created_at)
  ON grants.programme TO app_warehouse;
GRANT SELECT (id, programme_id, title, opens_at, closes_at, budget_minor, award_min_minor,
    award_max_minor, currency, created_at)
  ON grants.round TO app_warehouse;
GRANT SELECT (id, round_id, applicant_person_id, organisation_id, status, submitted_at,
    submitted_late, withdrawn_at, created_at, custom, applicant_kind, host_organisation_id)
  ON grants.application TO app_warehouse;
GRANT SELECT (id, application_id, role, country_code, position)
  ON grants.application_country TO app_warehouse;
GRANT SELECT (id, round_id, application_id, status, submitted_at)
  ON grants.assignment TO app_warehouse;
GRANT SELECT (id, assignment_id, stage_id, criterion_id, score)
  ON grants.score TO app_warehouse;
GRANT SELECT (id, label, weight)
  ON grants.rubric_criterion TO app_warehouse;
GRANT SELECT (id, application_id, outcome, amount_minor, currency, released_at)
  ON grants.decision TO app_warehouse;
GRANT SELECT (id, application_id, category, year, quarter, planned_minor, contracted_minor,
    actual_minor, position)
  ON grants.budget_line TO app_warehouse;
GRANT SELECT (id, application_id, due_on, amount_minor, basis, condition, paid_on, position,
    requested_at)
  ON grants.payment TO app_warehouse;
GRANT SELECT (id, application_id, state, offered_at, accepted_at)
  ON grants.agreement TO app_warehouse;
GRANT SELECT (id, application_id, title, payment_id, state, decided_at, position)
  ON grants.award_condition TO app_warehouse;
GRANT SELECT (id, application_id, award_before_minor, award_after_minor, status, settled_at,
    created_at)
  ON grants.variation TO app_warehouse;
GRANT SELECT (id, application_id, award_minor, paid_minor, released_minor, underspend_minor,
    closed_at)
  ON grants.closeout TO app_warehouse;
GRANT SELECT (id, title, respondents, opens_at, closes_at, archived_at, created_at)
  ON forms.form TO app_warehouse;
GRANT SELECT (id, definition)
  ON forms.form_version TO app_warehouse;
GRANT SELECT (id, form_id, form_version_id, route, respondent_person_id, status, answers,
    submitted_at, spam_marked_at)
  ON forms.response TO app_warehouse;
GRANT SELECT (id, name, version, archived_at, created_at)
  ON impact.framework TO app_warehouse;
GRANT SELECT (id, framework_id, name, position)
  ON impact.outcome TO app_warehouse;
GRANT SELECT (id, framework_id, outcome_id, name, unit, direction, aggregation, position,
    unit_label, currency)
  ON impact.indicator TO app_warehouse;
GRANT SELECT (id, framework_id, indicator_id, programme_id, period_start, period_end,
    baseline, target)
  ON impact.target TO app_warehouse;
GRANT SELECT (id, framework_id, indicator_id, programme_id, period_start, period_end, value,
    source, created_at, application_id, report_id, project_id, form_id, case_service_id)
  ON impact.result TO app_warehouse;
GRANT SELECT (id, payee_party_id, amount_minor, currency, due_on, source_module,
    source_kind, source_id, status, requested_at, paid_on, cancelled_at, returned_on,
    again_of)
  ON finance.payment_request TO app_warehouse;
GRANT SELECT (id, status, created_at, submitted_at, released_at, paid_on, cancelled_at)
  ON finance.payment_run TO app_warehouse;
GRANT SELECT (id, run_id, request_id)
  ON finance.payment_run_item TO app_warehouse;
