-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0556, down: the warehouse reader reads the 29 oldest feed tables
-- whole again, as migration 0294 granted them, and the grants by column go.

REVOKE SELECT (id, status)
  ON party.party FROM app_warehouse;
REVOKE SELECT (id, name, legal_form, website, created_at, custom)
  ON party.organisation FROM app_warehouse;
REVOKE SELECT (id, organisation_id, scheme, identifier, verified_at)
  ON party.organisation_identifier FROM app_warehouse;
REVOKE SELECT (id, created_at)
  ON party.person FROM app_warehouse;
REVOKE SELECT (id, title, summary, status, created_at)
  ON grants.programme FROM app_warehouse;
REVOKE SELECT (id, programme_id, title, opens_at, closes_at, budget_minor, award_min_minor,
    award_max_minor, currency, created_at)
  ON grants.round FROM app_warehouse;
REVOKE SELECT (id, round_id, applicant_person_id, organisation_id, status, submitted_at,
    submitted_late, withdrawn_at, created_at, custom, applicant_kind, host_organisation_id)
  ON grants.application FROM app_warehouse;
REVOKE SELECT (id, application_id, role, country_code, position)
  ON grants.application_country FROM app_warehouse;
REVOKE SELECT (id, round_id, application_id, status, submitted_at)
  ON grants.assignment FROM app_warehouse;
REVOKE SELECT (id, assignment_id, stage_id, criterion_id, score)
  ON grants.score FROM app_warehouse;
REVOKE SELECT (id, label, weight)
  ON grants.rubric_criterion FROM app_warehouse;
REVOKE SELECT (id, application_id, outcome, amount_minor, currency, released_at)
  ON grants.decision FROM app_warehouse;
REVOKE SELECT (id, application_id, category, year, quarter, planned_minor, contracted_minor,
    actual_minor, position)
  ON grants.budget_line FROM app_warehouse;
REVOKE SELECT (id, application_id, due_on, amount_minor, basis, condition, paid_on,
    position, requested_at)
  ON grants.payment FROM app_warehouse;
REVOKE SELECT (id, application_id, state, offered_at, accepted_at)
  ON grants.agreement FROM app_warehouse;
REVOKE SELECT (id, application_id, title, payment_id, state, decided_at, position)
  ON grants.award_condition FROM app_warehouse;
REVOKE SELECT (id, application_id, award_before_minor, award_after_minor, status,
    settled_at, created_at)
  ON grants.variation FROM app_warehouse;
REVOKE SELECT (id, application_id, award_minor, paid_minor, released_minor,
    underspend_minor, closed_at)
  ON grants.closeout FROM app_warehouse;
REVOKE SELECT (id, title, respondents, opens_at, closes_at, archived_at, created_at)
  ON forms.form FROM app_warehouse;
REVOKE SELECT (id, definition)
  ON forms.form_version FROM app_warehouse;
REVOKE SELECT (id, form_id, form_version_id, route, respondent_person_id, status, answers,
    submitted_at, spam_marked_at)
  ON forms.response FROM app_warehouse;
REVOKE SELECT (id, name, version, archived_at, created_at)
  ON impact.framework FROM app_warehouse;
REVOKE SELECT (id, framework_id, name, position)
  ON impact.outcome FROM app_warehouse;
REVOKE SELECT (id, framework_id, outcome_id, name, unit, direction, aggregation, position,
    unit_label, currency)
  ON impact.indicator FROM app_warehouse;
REVOKE SELECT (id, framework_id, indicator_id, programme_id, period_start, period_end,
    baseline, target)
  ON impact.target FROM app_warehouse;
REVOKE SELECT (id, framework_id, indicator_id, programme_id, period_start, period_end,
    value, source, created_at, application_id, report_id, project_id, form_id,
    case_service_id)
  ON impact.result FROM app_warehouse;
REVOKE SELECT (id, payee_party_id, amount_minor, currency, due_on, source_module,
    source_kind, source_id, status, requested_at, paid_on, cancelled_at, returned_on,
    again_of)
  ON finance.payment_request FROM app_warehouse;
REVOKE SELECT (id, status, created_at, submitted_at, released_at, paid_on, cancelled_at)
  ON finance.payment_run FROM app_warehouse;
REVOKE SELECT (id, run_id, request_id)
  ON finance.payment_run_item FROM app_warehouse;

GRANT SELECT ON
  party.party, party.organisation, party.organisation_identifier, party.person,
  grants.programme, grants.round, grants.application, grants.application_country,
  grants.assignment, grants.score, grants.rubric_criterion, grants.decision,
  grants.budget_line, grants.payment, grants.agreement, grants.award_condition,
  grants.variation, grants.closeout,
  forms.form, forms.form_version, forms.response,
  impact.framework, impact.outcome, impact.indicator, impact.target, impact.result,
  finance.payment_request, finance.payment_run, finance.payment_run_item
  TO app_warehouse;

-- On two of the tables the worker was granted its read after the warehouse
-- reader was (migration 0391), and a grant given again is listed last. So
-- the worker's is given again after it, in the same transaction, and the
-- tables' grants read exactly as they did before this migration. The worker
-- holds nothing else on either table.
REVOKE SELECT ON finance.payment_request, finance.payment_run_item FROM app_worker;
GRANT SELECT ON finance.payment_request, finance.payment_run_item TO app_worker;
