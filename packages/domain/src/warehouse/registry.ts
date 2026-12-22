// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The data contract registry (ADR 0016): one slot for each module that
// feeds the warehouse. Party and grants feed it in MVP1, forms, impact and
// governance since December 2026, finance (Payments) since v0.5.0, and crm,
// assure, privacy, engage, passport, atlas and finder since v1.1.0; each other
// module's slot stays empty until its contribution fills it. Every class here matches the
// classification map (packages/db/classification.ts), which the insight
// contracts' tests check.

import type { ModuleId } from '../platform/modules.ts';
import { defineDataContract, type DataContract } from './contract.ts';

const partyContract = defineDataContract('party', 1, {
  organisation: {
    id: 'internal',
    status: 'internal',
    name: 'internal',
    legal_form: 'internal',
    website: 'internal',
    org_id: 'internal',
    org_id_verified: 'internal',
    created_at: 'internal',
    identifier_gb_chc: 'internal',
    identifier_gb_sc: 'internal',
    identifier_gb_nic: 'internal',
    identifier_gb_coh: 'internal',
    identifier_gb_mpr: 'internal',
    identifier_xi_ror: 'internal',
  },
  organisation_identifier: {
    id: 'internal',
    organisation_id: 'internal',
    scheme: 'internal',
    identifier: 'internal',
    verified: 'internal',
    verified_at: 'internal',
  },
  organisation_field: {
    id: 'internal',
    organisation_id: 'internal',
    field: 'internal',
    field_label: 'internal',
    field_type: 'internal',
    value: 'internal',
    value_label: 'internal',
    value_number: 'internal',
    value_minor: 'internal',
    currency: 'internal',
    value_date: 'internal',
  },
  person: { id: 'internal', status: 'internal', created_at: 'internal' },
});

const grantsContract = defineDataContract('grants', 1, {
  programme: {
    id: 'internal',
    source_module: 'internal',
    title: 'public',
    summary: 'public',
    status: 'internal',
    created_at: 'internal',
  },
  commitment: {
    id: 'internal',
    source_module: 'internal',
    programme_id: 'internal',
    organisation_id: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
    committed_on: 'internal',
  },
  grants_round: {
    id: 'internal',
    programme_id: 'internal',
    title: 'public',
    opens_at: 'public',
    closes_at: 'public',
    budget_minor: 'internal',
    award_min_minor: 'public',
    award_max_minor: 'public',
    currency: 'public',
    created_at: 'internal',
  },
  grants_application: {
    id: 'internal',
    round_id: 'internal',
    organisation_id: 'internal',
    applicant_person_id: 'internal',
    applicant_kind: 'internal',
    host_organisation_id: 'internal',
    status: 'internal',
    submitted_at: 'internal',
    submitted_late: 'internal',
    withdrawn_at: 'internal',
    outcome: 'internal',
    commitment_id: 'internal',
    created_at: 'internal',
  },
  grants_score: {
    id: 'internal',
    application_id: 'internal',
    round_id: 'internal',
    stage_id: 'internal',
    assignment_id: 'internal',
    criterion_id: 'internal',
    criterion: 'internal',
    weight: 'internal',
    score: 'internal',
    submitted_at: 'internal',
  },
  grants_application_country: {
    id: 'internal',
    application_id: 'internal',
    role: 'internal',
    country_code: 'internal',
    position: 'internal',
  },
  grants_application_field: {
    id: 'internal',
    application_id: 'internal',
    field: 'internal',
    field_label: 'internal',
    field_type: 'internal',
    value: 'internal',
    value_label: 'internal',
    value_number: 'internal',
    value_minor: 'internal',
    currency: 'internal',
    value_date: 'internal',
  },
  grants_budget_line: {
    id: 'internal',
    application_id: 'internal',
    category: 'internal',
    year: 'internal',
    quarter: 'internal',
    planned_minor: 'internal',
    contracted_minor: 'internal',
    actual_minor: 'internal',
    position: 'internal',
  },
  grants_payment: {
    id: 'internal',
    application_id: 'internal',
    commitment_id: 'internal',
    due_on: 'internal',
    amount_minor: 'internal',
    currency: 'public',
    basis: 'internal',
    condition: 'internal',
    paid_on: 'internal',
    sent_at: 'internal',
    settled_on: 'internal',
    position: 'internal',
  },
  grants_agreement: {
    id: 'internal',
    application_id: 'internal',
    state: 'internal',
    offered_at: 'internal',
    accepted_at: 'internal',
  },
  grants_award_condition: {
    id: 'internal',
    application_id: 'internal',
    title: 'internal',
    payment_id: 'internal',
    state: 'internal',
    decided_at: 'internal',
    position: 'internal',
  },
  grants_variation: {
    id: 'internal',
    application_id: 'internal',
    award_before_minor: 'internal',
    award_after_minor: 'internal',
    status: 'internal',
    created_at: 'internal',
    settled_at: 'internal',
  },
  grants_closeout: {
    id: 'internal',
    application_id: 'internal',
    award_minor: 'internal',
    paid_minor: 'internal',
    released_minor: 'internal',
    underspend_minor: 'internal',
    closed_at: 'internal',
  },
});

const formsContract = defineDataContract('forms', 1, {
  forms_form: {
    id: 'internal',
    title: 'internal',
    respondents: 'internal',
    opens_at: 'internal',
    closes_at: 'internal',
    archived_at: 'internal',
    created_at: 'internal',
  },
  forms_response: {
    id: 'internal',
    form_id: 'internal',
    form_version_id: 'internal',
    route: 'internal',
    respondent_person_id: 'internal',
    submitted_at: 'internal',
  },
  forms_answer: {
    id: 'internal',
    response_id: 'internal',
    form_id: 'internal',
    field_id: 'internal',
    question: 'internal',
    classification: 'internal',
    value: 'internal',
  },
});

const impactContract = defineDataContract('impact', 1, {
  impact_framework: {
    id: 'internal',
    name: 'internal',
    version: 'internal',
    archived_at: 'internal',
    created_at: 'internal',
  },
  impact_outcome: {
    id: 'internal',
    framework_id: 'internal',
    name: 'internal',
    position: 'internal',
  },
  impact_indicator: {
    id: 'internal',
    framework_id: 'internal',
    outcome_id: 'internal',
    name: 'internal',
    unit: 'internal',
    unit_label: 'internal',
    direction: 'internal',
    aggregation: 'internal',
    position: 'internal',
  },
  impact_target: {
    id: 'internal',
    framework_id: 'internal',
    indicator_id: 'internal',
    programme_id: 'internal',
    period_start: 'internal',
    period_end: 'internal',
    baseline: 'internal',
    target: 'internal',
  },
  impact_result: {
    id: 'internal',
    framework_id: 'internal',
    indicator_id: 'internal',
    programme_id: 'internal',
    application_id: 'internal',
    period_start: 'internal',
    period_end: 'internal',
    value: 'internal',
    source: 'internal',
    recorded_at: 'internal',
  },
});

const financeContract = defineDataContract('finance', 1, {
  finance_payment: {
    id: 'internal',
    payee_party_id: 'internal',
    source_module: 'internal',
    source_kind: 'internal',
    source_id: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
    due_on: 'internal',
    status: 'internal',
    requested_at: 'internal',
    paid_on: 'internal',
    cancelled_at: 'internal',
  },
  finance_payment_run: {
    id: 'internal',
    status: 'internal',
    created_at: 'internal',
    submitted_at: 'internal',
    released_at: 'internal',
    paid_on: 'internal',
    cancelled_at: 'internal',
  },
  finance_payment_run_item: {
    id: 'internal',
    run_id: 'internal',
    payment_id: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
  },
});

const governanceContract = defineDataContract('governance', 1, {
  governance_board: {
    id: 'internal',
    name: 'internal',
    kind: 'internal',
    parent_id: 'internal',
    quorum: 'internal',
    archived_at: 'internal',
    created_at: 'internal',
  },
  governance_seat: {
    id: 'internal',
    board_id: 'internal',
    person_id: 'internal',
    role: 'internal',
    started_on: 'internal',
    ended_on: 'internal',
    term_ends_on: 'internal',
  },
  governance_meeting: {
    id: 'internal',
    board_id: 'internal',
    title: 'internal',
    held_on: 'internal',
    status: 'internal',
    minutes_approved_at: 'internal',
  },
  governance_attendance: {
    id: 'internal',
    meeting_id: 'internal',
    board_id: 'internal',
    held_on: 'internal',
    person_id: 'internal',
    status: 'internal',
  },
  governance_decision: {
    id: 'internal',
    board_id: 'internal',
    meeting_id: 'internal',
    title: 'internal',
    outcome: 'internal',
    decided_on: 'internal',
    votes_for: 'internal',
    votes_against: 'internal',
    votes_abstained: 'internal',
  },
  governance_vote: {
    id: 'internal',
    decision_id: 'internal',
    board_id: 'internal',
    decided_on: 'internal',
    person_id: 'internal',
    choice: 'internal',
  },
  governance_decision_organisation: {
    id: 'internal',
    decision_id: 'internal',
    organisation_id: 'internal',
  },
  governance_delegation_rule: {
    id: 'internal',
    duty: 'internal',
    action: 'internal',
    ceiling_minor: 'internal',
    currency: 'internal',
    approvers: 'internal',
    holder_kind: 'internal',
    holder_role: 'internal',
    holder_team_id: 'internal',
    holder_board_id: 'internal',
    ends_on: 'internal',
  },
});

const crmContract = defineDataContract('crm', 1, {
  crm_list: {
    id: 'internal',
    archived_at: 'internal',
    created_at: 'internal',
  },
  crm_list_member: {
    id: 'internal',
    list_id: 'internal',
    party_kind: 'internal',
    organisation_id: 'internal',
    added_at: 'internal',
  },
  crm_interaction: {
    id: 'internal',
    party_kind: 'internal',
    organisation_id: 'internal',
    kind: 'internal',
    recorded_in: 'internal',
    occurred_at: 'internal',
  },
  crm_relationship: {
    id: 'internal',
    kind: 'internal',
    kind_label: 'internal',
    from_kind: 'internal',
    from_organisation_id: 'internal',
    to_kind: 'internal',
    to_organisation_id: 'internal',
    starts_on: 'internal',
    ends_on: 'internal',
  },
  crm_merge: {
    id: 'internal',
    party_kind: 'internal',
    action: 'internal',
    merged_at: 'internal',
  },
});

const assureContract = defineDataContract('assure', 1, {
  assure_register_check: {
    id: 'internal',
    organisation_id: 'internal',
    registry: 'internal',
    outcome: 'internal',
    registry_status: 'internal',
    accounts_period_end: 'internal',
    income_minor: 'internal',
    income_currency: 'internal',
    expenditure_minor: 'internal',
    expenditure_currency: 'internal',
    accounts_overdue: 'internal',
    fetched_at: 'internal',
    latest: 'internal',
  },
  assure_screening: {
    id: 'internal',
    party_kind: 'internal',
    organisation_id: 'internal',
    trigger: 'internal',
    status: 'internal',
    names_screened: 'internal',
    matches_raised: 'internal',
    created_at: 'internal',
    completed_at: 'internal',
  },
  assure_screening_match: {
    id: 'internal',
    screening_id: 'internal',
    raised_at: 'internal',
    outcome: 'internal',
    reason: 'internal',
    decided_at: 'internal',
  },
  assure_checklist: {
    id: 'internal',
    name: 'internal',
    programme_id: 'internal',
    archived_at: 'internal',
    created_at: 'internal',
  },
  assure_checklist_response: {
    id: 'internal',
    checklist_id: 'internal',
    application_id: 'internal',
    started_at: 'internal',
    completed_at: 'internal',
  },
  assure_visit: {
    id: 'internal',
    organisation_id: 'internal',
    application_id: 'internal',
    visited_on: 'internal',
    visit_type: 'internal',
    planned: 'internal',
  },
  assure_rating: {
    id: 'internal',
    organisation_id: 'internal',
    rating: 'internal',
    rated_at: 'internal',
    latest: 'internal',
  },
  assure_income: {
    id: 'internal',
    organisation_id: 'internal',
    year_end: 'internal',
    income_minor: 'internal',
    currency: 'internal',
    source: 'internal',
    entered_at: 'internal',
  },
});

const privacyContract = defineDataContract('privacy', 1, {
  privacy_rights_request: {
    id: 'internal',
    kind: 'internal',
    channel: 'internal',
    identity_check: 'internal',
    status: 'internal',
    received_on: 'internal',
    due_on: 'internal',
    closed_on: 'internal',
    outcome: 'internal',
    on_time: 'internal',
  },
  privacy_breach: {
    id: 'internal',
    became_aware_at: 'internal',
    approx_people: 'internal',
    approx_records: 'internal',
    risk_level: 'internal',
    ico_needed: 'internal',
    people_needed: 'internal',
    ico_told_at: 'internal',
    ico_on_time: 'internal',
    people_told_at: 'internal',
  },
  privacy_dpia: {
    id: 'internal',
    title: 'internal',
    status: 'internal',
    created_at: 'internal',
    signed_off_at: 'internal',
    review_on: 'internal',
  },
  privacy_activity: {
    id: 'internal',
    name: 'internal',
    legal_basis: 'internal',
    special_category_condition: 'internal',
    archived_at: 'internal',
    created_at: 'internal',
  },
  privacy_processor: {
    id: 'internal',
    name: 'internal',
    service: 'internal',
    country_code: 'internal',
    contract_signed_on: 'internal',
    transfer_safeguard: 'internal',
    archived_at: 'internal',
  },
});

const engageContract = defineDataContract('engage', 1, {
  engage_mailing: {
    id: 'internal',
    name: 'internal',
    purpose: 'internal',
    audience_kind: 'internal',
    status: 'internal',
    created_at: 'internal',
    queued_at: 'internal',
    completed_at: 'internal',
  },
  engage_delivery: {
    id: 'internal',
    mailing_id: 'internal',
    status: 'internal',
    reason: 'internal',
    attempted_at: 'internal',
  },
  engage_story: {
    id: 'internal',
    status: 'internal',
    created_at: 'internal',
    published_at: 'internal',
    withdrawn_at: 'internal',
  },
  engage_event: {
    id: 'internal',
    title: 'internal',
    kind: 'internal',
    programme_id: 'internal',
    starts_on: 'internal',
    ends_on: 'internal',
    capacity: 'internal',
    cancelled_at: 'internal',
  },
  engage_event_attendee: {
    id: 'internal',
    event_id: 'internal',
    starts_on: 'internal',
    organisation_id: 'internal',
    status: 'internal',
    source: 'internal',
  },
});

const passportContract = defineDataContract('passport', 1, {
  passport_document: {
    id: 'internal',
    kind: 'internal',
    needed: 'internal',
    versions: 'internal',
    approved_on: 'internal',
    expires_on: 'internal',
    created_at: 'internal',
    archived_at: 'internal',
  },
  passport_year: {
    id: 'internal',
    ended_on: 'internal',
    currency: 'internal',
    income_minor: 'internal',
    spending_minor: 'internal',
    reserves_minor: 'internal',
    employees: 'internal',
    volunteers: 'internal',
    accounts_checked: 'internal',
  },
  passport_share: {
    id: 'internal',
    funder: 'internal',
    purpose: 'internal',
    status: 'internal',
    opened_at: 'internal',
    closes_on: 'internal',
    decided_at: 'internal',
    documents: 'internal',
  },
  passport_request: {
    id: 'internal',
    organisation_id: 'internal',
    application_id: 'internal',
    purpose: 'internal',
    status: 'internal',
    created_at: 'internal',
    closes_on: 'internal',
    opened_at: 'internal',
    answered_at: 'internal',
  },
});

const atlasContract = defineDataContract('atlas', 1, {
  atlas_gap: {
    id: 'internal',
    place: 'internal',
    theme: 'internal',
    stage: 'internal',
    closed: 'internal',
    review_on: 'internal',
    currency: 'internal',
    grants_then: 'internal',
    amount_then_minor: 'internal',
    own_grants_then: 'internal',
    own_amount_then_minor: 'internal',
    created_at: 'internal',
    closed_at: 'internal',
  },
});

const finderContract = defineDataContract('finder', 1, {
  finder_opportunity: {
    id: 'internal',
    funder: 'internal',
    name: 'internal',
    currency: 'internal',
    smallest_minor: 'internal',
    largest_minor: 'internal',
    opens_on: 'internal',
    closes_on: 'internal',
    fit_score: 'internal',
    ruled_out: 'internal',
    fit_decision: 'internal',
    checked_at: 'internal',
    created_at: 'internal',
    archived_at: 'internal',
  },
  finder_bid: {
    id: 'internal',
    opportunity_id: 'internal',
    funder: 'internal',
    stage: 'internal',
    state: 'internal',
    currency: 'internal',
    asked_minor: 'internal',
    awarded_minor: 'internal',
    deadline_on: 'internal',
    sent_on: 'internal',
    expected_on: 'internal',
    decided_on: 'internal',
    reason: 'internal',
    created_at: 'internal',
  },
  finder_report: {
    id: 'internal',
    bid_id: 'internal',
    due_on: 'internal',
    sent_on: 'internal',
  },
});

/** Null until the module's contribution is built. */
export const dataContracts = {
  party: partyContract,
  grants: grantsContract,
  crm: crmContract,
  assure: assureContract,
  forms: formsContract,
  privacy: privacyContract,
  insight: null,
  impact: impactContract,
  finance: financeContract,
  governance: governanceContract,
  engage: engageContract,
  connect: null,
  dca: null,
  funds: null,
  people: null,
  volunteers: null,
  field: null,
  finder: finderContract,
  fundraising: null,
  cases: null,
  membership: null,
  assist: null,
  atlas: atlasContract,
  passport: passportContract,
} as const satisfies Partial<Record<ModuleId, DataContract | null>>;

export type DataContractModule = keyof typeof dataContracts;

/** The version a module's contribution emits, or never while its slot is empty. */
export type DataContractVersion<M extends ModuleId> = M extends DataContractModule
  ? (typeof dataContracts)[M] extends { readonly version: infer V }
    ? V
    : never
  : never;

/**
 * Everything wrong with a contribution against the registry, as sentences:
 * a module with no contract, or a contribution that names no version or
 * another one. The load script runs it before reading any rows.
 */
export function contributionProblems(contribution: {
  readonly module: ModuleId;
  readonly contractVersion?: number;
}): string[] {
  const { module, contractVersion } = contribution;
  const contract = Object.hasOwn(dataContracts, module)
    ? (dataContracts as Partial<Record<ModuleId, DataContract | null>>)[module]
    : null;
  if (!contract) return [`${module} has no data contract.`];
  if (contractVersion !== contract.version) {
    return [`The ${module} contribution must emit data contract version ${contract.version}.`];
  }
  return [];
}
