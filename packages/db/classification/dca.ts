// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the dca schema (migration 0444, ADR 0016, ADR
// 0074): the charity's own work beside its grants. The projects, what they
// cost and what they buy are the organisation's own. Three things are about
// a party of the shared record, who may be a person: who works on a project
// from outside, who quotes and is contracted, and who was given help.
//
// What is written about them in a note is personal, and an erasure empties
// it. A contract, its payments and the quote it came from stay as the
// record of what the charity agreed and paid, and with the party erased
// they name nobody. Subject access includes all of it.
//
// Every row is kept for the tenant's lifetime: a charity answers for what
// it did and what it spent for as long as it reports on it.

import type {
  ClassificationRegistry,
  FieldClassification,
  ProcessingEntry,
  ProcessingRegistry,
  SubjectPathRegistry,
} from '../classification.ts';

const internal: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'tenant_lifetime' },
};
const personal: FieldClassification = { ...internal, sensitivity: 'personal' };

const key = { tenant_id: internal, id: internal } as const;
const made = { created_at: internal, created_by: internal } as const;
const changed = { ...made, updated_at: internal, updated_by: internal } as const;

export const dca = {
  'dca.settings': {
    ...key,
    buying_rules: internal,
    programme_activities: internal,
    updated_at: internal,
    updated_by: internal,
    warn_days: internal,
    words: internal,
  },
  'dca.project': {
    ...key,
    activity_key: internal,
    budget_set_at: internal,
    close_note: internal,
    closed_at: internal,
    closed_by: internal,
    currency: internal,
    ends_on: internal,
    framework_ids: internal,
    kind_key: internal,
    lead_id: internal,
    name: internal,
    reference: internal,
    stage_key: internal,
    starts_on: internal,
    summary: internal,
    ...changed,
  },
  'dca.milestone': {
    ...key,
    done_on: internal,
    due_on: internal,
    name: internal,
    note: internal,
    project_id: internal,
    ...changed,
  },
  'dca.team_member': {
    ...key,
    from_on: internal,
    membership_id: internal,
    project_id: internal,
    role_key: internal,
    to_on: internal,
    ...made,
  },
  'dca.partner': {
    ...key,
    from_on: internal,
    note: personal,
    party_id: internal,
    project_id: internal,
    role_key: internal,
    to_on: internal,
    ...made,
  },
  'dca.budget_line': {
    ...key,
    amount_minor: internal,
    category_key: internal,
    description: internal,
    position: internal,
    project_id: internal,
    ...made,
  },
  'dca.cost': {
    ...key,
    amount_minor: internal,
    category_key: internal,
    description: internal,
    project_id: internal,
    reference: internal,
    spent_on: internal,
    status: internal,
    voided_at: internal,
    voided_by: internal,
    ...made,
  },
  'dca.purchase': {
    ...key,
    cancel_reason: internal,
    cancelled_at: internal,
    cancelled_by: internal,
    category_key: internal,
    estimate_minor: internal,
    need: internal,
    needed_by: internal,
    project_id: internal,
    title: internal,
    ...changed,
  },
  'dca.quote': {
    ...key,
    amount_minor: internal,
    note: personal,
    purchase_id: internal,
    received_on: internal,
    supplier_party_id: internal,
    valid_until: internal,
    ...made,
  },
  'dca.purchase_approval': {
    ...key,
    amount_minor: internal,
    approval_request_id: internal,
    definition_key: internal,
    purchase_id: internal,
    quote_id: internal,
    quotes_held: internal,
    quotes_wanted: internal,
    reason: internal,
    settled_at: internal,
    settled_by: internal,
    status: internal,
    step_id: internal,
    warnings: internal,
    ...made,
  },
  'dca.contract': {
    ...key,
    category_key: internal,
    currency: internal,
    end_note: internal,
    ended_on: internal,
    ends_on: internal,
    notice_days: internal,
    project_id: internal,
    purchase_id: internal,
    reason: internal,
    reference: internal,
    renews: internal,
    signed_on: internal,
    starts_on: internal,
    supplier_party_id: internal,
    title: internal,
    value_minor: internal,
    warnings: internal,
    ...changed,
  },
  'dca.contract_payment': {
    ...key,
    amount_minor: internal,
    contract_id: internal,
    description: internal,
    due_on: internal,
    paid_on: internal,
    reference: internal,
    status: internal,
    ...changed,
  },
  'dca.document': {
    ...key,
    contract_id: internal,
    file_id: internal,
    project_id: internal,
    purchase_id: internal,
    title: internal,
    ...made,
  },
  'dca.support': {
    ...key,
    given_by: internal,
    given_on: internal,
    grant_id: internal,
    grantee_party_id: internal,
    kind_key: internal,
    minutes: internal,
    note: personal,
    project_id: internal,
    ...changed,
  },
  'dca.shared_cost': {
    ...key,
    amount_minor: internal,
    basis: internal,
    currency: internal,
    name: internal,
    year_starts_on: internal,
    ...changed,
  },
  'dca.project_task': {
    ...key,
    project_id: internal,
    task_id: internal,
  },
} as const satisfies ClassificationRegistry;

const none = (reason: string) => ({ kind: 'none', reason }) as const;
const work = none("The organisation's own work and what it costs, which name no party.");

export const dcaSubjects: SubjectPathRegistry = {
  'dca.settings': none("The organisation's own words and buying rules."),
  'dca.project': work,
  'dca.milestone': work,
  'dca.team_member': none('Which member of staff works on a project, by their membership.'),
  'dca.partner': { kind: 'party', column: 'party_id' },
  'dca.budget_line': work,
  'dca.cost': work,
  'dca.purchase': work,
  'dca.quote': { kind: 'party', column: 'supplier_party_id' },
  'dca.purchase_approval': { kind: 'join', column: 'quote_id', table: 'dca.quote' },
  'dca.contract': { kind: 'party', column: 'supplier_party_id' },
  'dca.contract_payment': { kind: 'join', column: 'contract_id', table: 'dca.contract' },
  'dca.document': none('A file kept with a project, a purchase or a contract, by its id.'),
  'dca.support': { kind: 'party', column: 'grantee_party_id' },
  'dca.shared_cost': work,
  'dca.project_task': work,
};

/** Doing what the charity is for, and buying what that needs. Each basis is a proposal for the solicitor. */
const record = (
  dataSubjects: ProcessingEntry['dataSubjects'] = [],
  dataCategories: ProcessingEntry['dataCategories'] = [],
): ProcessingEntry => ({
  purpose: 'charitable_activities',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects,
  dataCategories,
});

export const dcaProcessing: ProcessingRegistry<typeof dca> = {
  'dca.settings': record(),
  'dca.project': record(),
  'dca.milestone': record(),
  'dca.team_member': record(),
  'dca.partner': record(['supplier'], ['other']),
  'dca.budget_line': record(),
  'dca.cost': record(),
  'dca.purchase': record(),
  'dca.quote': record(['supplier'], ['financial', 'other']),
  'dca.purchase_approval': record(['supplier'], ['financial']),
  'dca.contract': record(['supplier'], ['financial']),
  'dca.contract_payment': record(['supplier'], ['financial']),
  'dca.document': record(),
  'dca.support': record(['applicant'], ['other']),
  'dca.shared_cost': record(),
  'dca.project_task': record(),
};
