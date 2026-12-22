-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- Migration 0404, up: CRM, Due Diligence, Data Protection and Communications
-- feed the warehouse (#370). app_warehouse reads the columns their data
-- contracts send, the columns those are chosen or ordered by, and the tenant
-- id each table's row-level security checks. A CRM or screening row's party
-- id is read beside the party's kind so that a person's id can be left out.
-- Whose rights request it was, whom a mailing went to, who was asked to an
-- event and whose name was screened are not granted at all, and nor is any
-- summary, finding, answer, description, reasoning, title of a story, name
-- of a list or file.
GRANT USAGE ON SCHEMA crm, assure, privacy, engage TO app_warehouse;

GRANT SELECT (tenant_id, id, archived_at, created_at) ON crm.list TO app_warehouse;
GRANT SELECT (tenant_id, id, list_id, party_id, created_at) ON crm.list_member TO app_warehouse;
GRANT SELECT (tenant_id, id, party_id, kind, source_module, occurred_at)
  ON crm.interaction TO app_warehouse;
GRANT SELECT (tenant_id, id, kind, custom_kind_id, from_kind, from_party_id, to_kind, to_party_id,
              starts_on, ends_on)
  ON crm.relationship TO app_warehouse;
GRANT SELECT (tenant_id, id, label) ON crm.relationship_kind TO app_warehouse;
GRANT SELECT (tenant_id, id, kind, action, merged_at) ON crm.merge_record TO app_warehouse;

GRANT SELECT (tenant_id, id, organisation_id, registry, outcome, registry_status,
              accounts_period_end, income_minor, income_currency, expenditure_minor,
              expenditure_currency, accounts_overdue, fetched_at)
  ON assure.lookup_snapshot TO app_warehouse;
GRANT SELECT (tenant_id, id, party_id, trigger, status, names_screened, matches_raised, created_at,
              completed_at)
  ON assure.screening_run TO app_warehouse;
GRANT SELECT (tenant_id, id, run_id, created_at) ON assure.screening_match TO app_warehouse;
GRANT SELECT (tenant_id, id, match_id, outcome, reason_code, decided_at)
  ON assure.match_decision TO app_warehouse;
GRANT SELECT (tenant_id, id, name, programme_id, archived_at, created_at)
  ON assure.checklist TO app_warehouse;
GRANT SELECT (tenant_id, id, checklist_id, application_id, created_at, completed_at)
  ON assure.checklist_response TO app_warehouse;
GRANT SELECT (tenant_id, id, organisation_id, application_id, visited_on, visit_type, planned)
  ON assure.monitoring_visit TO app_warehouse;
GRANT SELECT (tenant_id, id, organisation_id, rating, created_at)
  ON assure.organisation_rating TO app_warehouse;
GRANT SELECT (tenant_id, id, organisation_id, year_end, income_minor, currency, source, created_at)
  ON assure.organisation_income TO app_warehouse;

GRANT SELECT (tenant_id, id, kind, channel, identity_check, clock_state, received_at, received_on,
              due_on)
  ON privacy.rights_request TO app_warehouse;
GRANT SELECT (tenant_id, id, request_id, kind, occurred_on, reason_code)
  ON privacy.request_clock_event TO app_warehouse;
GRANT SELECT (tenant_id, id, became_aware_at, approx_subjects, approx_records, ico_notified_at,
              subjects_notified_at)
  ON privacy.breach TO app_warehouse;
GRANT SELECT (tenant_id, id, breach_id, risk_level, notify_ico, notify_subjects, created_at)
  ON privacy.breach_assessment TO app_warehouse;
GRANT SELECT (tenant_id, id, title, status, created_at, signed_off_at, review_on)
  ON privacy.dpia TO app_warehouse;
GRANT SELECT (tenant_id, id, name, legal_basis, special_category_condition, archived_at, created_at)
  ON privacy.processing_activity TO app_warehouse;
GRANT SELECT (tenant_id, id, name, service, country_code, contract_signed_on, transfer_safeguard,
              archived_at, created_at)
  ON privacy.processor TO app_warehouse;

GRANT SELECT (tenant_id, id, name, purpose, audience_kind, state, created_at, queued_at,
              completed_at)
  ON engage.mailing TO app_warehouse;
GRANT SELECT (tenant_id, id, mailing_id, state, code, attempted_at)
  ON engage.delivery TO app_warehouse;
GRANT SELECT (tenant_id, id, state, created_at, published_at, withdrawn_at)
  ON engage.story TO app_warehouse;
GRANT SELECT (tenant_id, id, title, kind, programme_id, starts_on, ends_on, capacity, cancelled_at)
  ON engage.event TO app_warehouse;
GRANT SELECT (tenant_id, id, event_id, organisation_id, status, source)
  ON engage.event_attendee TO app_warehouse;
