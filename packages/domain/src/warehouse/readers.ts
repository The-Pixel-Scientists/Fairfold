// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which permissions open each warehouse table to a report's reader (ADR 0016).
// A report shows a tool's records only to somebody whose role opens those
// records in the tool itself, so each table names the permission its tool's
// own pages ask for. Any one of those listed is enough, and a table that lists
// none is open to everybody who reads reports. The feed, the snapshot and the
// outside BI service do not come here: whoever sets them up has them whole.

import type { Permission } from '../platform/access.ts';
import type { WarehouseTableName } from './tables.ts';

/** Applications, or the figures on How grants are doing, which analysts have. */
const grants = ['grants.applications.read', 'grants.progress.read'] as const;
const funds = ['funds.records.read'] as const;
const activities = ['dca.records.read'] as const;
const members = ['membership.records.read'] as const;
const volunteers = ['volunteers.records.read'] as const;
const candidates = ['people.candidates.read'] as const;
const boards = ['governance.records.read'] as const;

export const warehouseReaders: Readonly<Record<WarehouseTableName, readonly Permission[]>> = {
  date: [],
  organisation: ['party.records.read'],
  organisation_identifier: ['party.records.read'],
  organisation_field: ['party.records.read'],
  person: ['party.records.read'],
  programme: grants,
  commitment: grants,
  commitment_month: grants,
  grants_round: grants,
  grants_application: grants,
  // Who scored what is for whoever runs the assessment or records its decisions.
  grants_score: ['grants.reviews.assign', 'grants.decisions.record'],
  grants_application_country: grants,
  grants_application_field: grants,
  grants_budget_line: grants,
  grants_payment: grants,
  grants_agreement: grants,
  grants_award_condition: grants,
  grants_variation: grants,
  grants_closeout: grants,
  grants_fellowship: grants,
  grants_vote: grants,
  forms_form: ['forms.responses.read', 'forms.forms.manage'],
  forms_response: ['forms.responses.read'],
  forms_answer: ['forms.responses.read'],
  impact_framework: ['impact.frameworks.read'],
  impact_outcome: ['impact.frameworks.read'],
  impact_indicator: ['impact.frameworks.read'],
  impact_target: ['impact.frameworks.read'],
  impact_result: ['impact.frameworks.read'],
  finance_payment: ['finance.payments.read'],
  finance_payment_run: ['finance.payments.read'],
  finance_payment_run_item: ['finance.payments.read'],
  finance_owed: ['finance.payments.read'],
  finance_owed_due: ['finance.payments.read'],
  finance_owed_receipt: ['finance.payments.read'],
  governance_board: boards,
  governance_seat: boards,
  governance_meeting: boards,
  governance_attendance: boards,
  governance_decision: boards,
  governance_vote: boards,
  governance_decision_organisation: boards,
  governance_delegation_rule: boards,
  governance_risk: boards,
  governance_risk_rating: boards,
  governance_policy: ['governance.records.read', 'governance.policies.manage'],
  governance_incident: ['governance.incidents.read'],
  crm_list: ['crm.records.read'],
  crm_list_member: ['crm.records.read'],
  crm_interaction: ['crm.records.read'],
  crm_relationship: ['crm.records.read'],
  crm_merge: ['crm.records.read'],
  assure_register_check: ['assure.lookup.read'],
  assure_screening: ['assure.screening.read'],
  assure_screening_match: ['assure.screening.read'],
  assure_checklist: ['assure.checklists.complete'],
  assure_checklist_response: ['assure.checklists.complete'],
  assure_visit: ['assure.visits.manage'],
  assure_rating: ['assure.checklists.complete'],
  assure_income: ['assure.checklists.complete'],
  privacy_rights_request: ['privacy.overview.read'],
  privacy_breach: ['privacy.overview.read'],
  privacy_dpia: ['privacy.overview.read'],
  privacy_activity: ['privacy.overview.read'],
  privacy_processor: ['privacy.overview.read'],
  engage_mailing: ['engage.mailings.read'],
  engage_delivery: ['engage.mailings.read'],
  engage_story: ['engage.mailings.read'],
  engage_event: ['engage.mailings.read'],
  engage_event_attendee: ['engage.mailings.read'],
  funds_period: funds,
  funds_fund: funds,
  funds_budget: funds,
  funds_accounts_figure: funds,
  funds_allocation: funds,
  funds_budget_move: funds,
  volunteer_role: volunteers,
  volunteer: volunteers,
  volunteer_involvement: volunteers,
  volunteer_shift: volunteers,
  volunteer_booking: volunteers,
  volunteer_hours: volunteers,
  volunteer_expense: volunteers,
  field_submission: ['field.sends.oversee'],
  passport_document: ['passport.profile.read'],
  passport_year: ['passport.profile.read'],
  passport_share: ['passport.profile.read'],
  passport_request: ['passport.received.read', 'passport.requests.manage'],
  vacancy: ['people.vacancies.read'],
  job_application: candidates,
  job_application_move: candidates,
  job_interview: candidates,
  job_offer: candidates,
  member_grade: members,
  member: members,
  member_application: members,
  member_term: members,
  member_charge: members,
  member_payment: members,
  member_booking: members,
  member_activity: ['membership.development.read'],
  member_review: ['membership.development.read'],
  case_service: ['cases.figures.read'],
  case_month: ['cases.figures.read'],
  atlas_gap: ['atlas.map.read'],
  agent_proposal: ['connect.proposals.decide'],
  finder_opportunity: ['finder.bids.read'],
  finder_bid: ['finder.bids.read'],
  finder_report: ['finder.bids.read'],
  dca_project: activities,
  dca_milestone: activities,
  dca_partner: activities,
  dca_budget_line: activities,
  dca_cost: activities,
  dca_purchase: activities,
  dca_quote: activities,
  dca_contract: activities,
  dca_contract_payment: activities,
  dca_support: activities,
  fundraising_campaign: ['fundraising.records.read'],
  fundraising_ask: ['fundraising.records.read'],
  fundraising_promise: ['fundraising.records.read'],
  fundraising_legacy: ['fundraising.records.read'],
  fundraising_gift: ['fundraising.records.read'],
  fundraising_given_back: ['fundraising.records.read'],
  fundraising_claim: ['fundraising.records.read'],
};

/** Whether somebody holding `permissions` may read `table` in a report. */
export function opensTable(
  table: WarehouseTableName,
  permissions: { readonly has: (permission: Permission) => boolean },
): boolean {
  const needed = warehouseReaders[table];
  return needed.length === 0 || needed.some((permission) => permissions.has(permission));
}
