// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The data contract registry (ADR 0016): one slot for each module that
// feeds the warehouse. Party and grants feed it in MVP1, forms, impact and
// governance, funds and dca since December 2026, and finance (Payments) since v0.5.0; each
// other module's slot stays empty until its contribution task fills it. Every
// class here matches the classification map (packages/db/classification.ts),
// which the insight contracts' tests check.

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
    project_id: 'internal',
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
  finance_owed: {
    id: 'internal',
    payer_party_id: 'internal',
    kind: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
    agreed_on: 'internal',
    source_module: 'internal',
    source_kind: 'internal',
    source_id: 'internal',
    status: 'internal',
    closed_at: 'internal',
    created_at: 'internal',
  },
  finance_owed_due: {
    id: 'internal',
    owed_id: 'internal',
    due_on: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
  },
  finance_owed_receipt: {
    id: 'internal',
    owed_id: 'internal',
    received_on: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
    created_at: 'internal',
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

const fundsContract = defineDataContract('funds', 1, {
  funds_period: {
    id: 'internal',
    name: 'internal',
    starts_on: 'internal',
    ends_on: 'internal',
    closed_at: 'internal',
  },
  funds_fund: {
    id: 'internal',
    name: 'internal',
    code: 'internal',
    fund_type: 'internal',
    treatment: 'internal',
    currency: 'internal',
    spend_from: 'internal',
    spend_by: 'internal',
    closed_at: 'internal',
    created_at: 'internal',
  },
  funds_budget: {
    id: 'internal',
    fund_id: 'internal',
    period_id: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
  },
  funds_allocation: {
    id: 'internal',
    fund_id: 'internal',
    used_by: 'internal',
    source_kind: 'internal',
    source_id: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
    created_at: 'internal',
  },
  funds_budget_move: {
    id: 'internal',
    from_fund_id: 'internal',
    from_period_id: 'internal',
    to_fund_id: 'internal',
    to_period_id: 'internal',
    amount_minor: 'internal',
    currency: 'internal',
    status: 'internal',
    created_at: 'internal',
    settled_at: 'internal',
  },
});

const dcaContract = defineDataContract('dca', 1, {
  dca_project: {
    id: 'internal',
    reference: 'internal',
    name: 'internal',
    project_kind: 'internal',
    stage: 'internal',
    phase: 'internal',
    activity: 'internal',
    starts_on: 'internal',
    ends_on: 'internal',
    currency: 'internal',
    closed_at: 'internal',
    created_at: 'internal',
  },
  dca_milestone: {
    id: 'internal',
    project_id: 'internal',
    name: 'internal',
    due_on: 'internal',
    done_on: 'internal',
  },
  dca_partner: {
    id: 'internal',
    project_id: 'internal',
    party_id: 'internal',
    partner_role: 'internal',
    from_on: 'internal',
    to_on: 'internal',
  },
  dca_budget_line: {
    id: 'internal',
    project_id: 'internal',
    category: 'internal',
    support_cost: 'internal',
    amount_minor: 'internal',
  },
  dca_cost: {
    id: 'internal',
    project_id: 'internal',
    category: 'internal',
    support_cost: 'internal',
    spent_on: 'internal',
    amount_minor: 'internal',
  },
  dca_contract: {
    id: 'internal',
    project_id: 'internal',
    supplier_party_id: 'internal',
    reference: 'internal',
    title: 'internal',
    category: 'internal',
    value_minor: 'internal',
    currency: 'internal',
    signed_on: 'internal',
    starts_on: 'internal',
    ends_on: 'internal',
    ended_on: 'internal',
  },
  dca_contract_payment: {
    id: 'internal',
    contract_id: 'internal',
    due_on: 'internal',
    amount_minor: 'internal',
    status: 'internal',
    paid_on: 'internal',
  },
  dca_support: {
    id: 'internal',
    grantee_party_id: 'internal',
    grant_id: 'internal',
    project_id: 'internal',
    support_kind: 'internal',
    given_on: 'internal',
    minutes: 'internal',
  },
});

/** Null until the module's contribution is built (crm in S12-51, for example). */
export const dataContracts = {
  party: partyContract,
  grants: grantsContract,
  crm: null,
  assure: null,
  forms: formsContract,
  privacy: null,
  insight: null,
  impact: impactContract,
  finance: financeContract,
  governance: governanceContract,
  engage: null,
  connect: null,
  dca: dcaContract,
  funds: fundsContract,
  people: null,
  volunteers: null,
  field: null,
  finder: null,
  fundraising: null,
  cases: null,
  membership: null,
  assist: null,
  atlas: null,
  passport: null,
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
