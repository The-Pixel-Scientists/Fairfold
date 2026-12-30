// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the funds schema (migrations 0409, 0500 and 0563,
// ADR 0016, ADR 0072, ADR 0133). funds holds the organisation's plans for
// its money: its funds, the periods and budgets, which fund each award draws
// on, and moves between budgets. It also holds what a member recorded about
// a fund: figures copied from the accounts, charges, what its investments
// did, and what its donor said about an award. It holds no money and no
// payment. Ids, codes, amounts and dates are internal, and so are the
// organisation's own words for a fund, which the screens ask to be kept free
// of people's names. The note of what a donor said is about the donor, so it
// is personal.
//
// A fund names its donor in donor_party_id, and so does what a donor said
// about an award from one, so subject access finds both and a merge moves
// both. An erasure empties the notes of what the donor said, and leaves
// their answers and the fund as they are: what the money may be spent on
// still binds the charity, and the party they name no longer names anyone.
// An award's funds are about the organisation's money, and reach the award
// by its id alone.
//
// Every row is kept for the tenant's lifetime: a charity reports what its
// funds were for and how they were spent for as long as it holds them.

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
const changed = {
  created_at: internal,
  created_by: internal,
  updated_at: internal,
  updated_by: internal,
} as const;

export const funds = {
  'funds.settings': {
    ...key,
    types: internal,
    warn_days: internal,
    income_fund_id: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'funds.period': {
    ...key,
    name: internal,
    starts_on: internal,
    ends_on: internal,
    closed_at: internal,
    ...changed,
  },
  'funds.fund': {
    ...key,
    name: internal,
    code: internal,
    type_key: internal,
    currency: internal,
    description: internal,
    restriction: internal,
    donor_party_id: internal,
    uses: internal,
    spend_from: internal,
    spend_by: internal,
    closed_at: internal,
    keeps_capital: internal,
    gifts_to_capital: internal,
    gifts_to_capital_changed_on: internal,
    ask_donor: internal,
    ...changed,
  },
  'funds.fund_programme': {
    ...key,
    fund_id: internal,
    programme_id: internal,
  },
  'funds.budget': {
    ...key,
    fund_id: internal,
    period_id: internal,
    amount_minor: internal,
    currency: internal,
    note: internal,
    ...changed,
  },
  'funds.accounts_figure': {
    ...key,
    fund_id: internal,
    as_at: internal,
    amount_minor: internal,
    overdrawn: internal,
    promised_minor: internal,
    capital_minor: internal,
    currency: internal,
    note: internal,
    created_at: internal,
    created_by: internal,
    removed_at: internal,
    removed_by: internal,
  },
  'funds.allocation': {
    ...key,
    fund_id: internal,
    source_module: internal,
    source_kind: internal,
    source_id: internal,
    amount_minor: internal,
    currency: internal,
    warnings: internal,
    reason: internal,
    created_at: internal,
    created_by: internal,
  },
  'funds.budget_move': {
    ...key,
    from_fund_id: internal,
    from_period_id: internal,
    to_fund_id: internal,
    to_period_id: internal,
    amount_minor: internal,
    currency: internal,
    reason: internal,
    warnings: internal,
    status: internal,
    approval_request_id: internal,
    definition_key: internal,
    step_id: internal,
    created_at: internal,
    created_by: internal,
    settled_at: internal,
    settled_by: internal,
  },
  'funds.fund_task': {
    ...key,
    task_id: internal,
    fund_id: internal,
  },
  'funds.charge_rule': {
    ...key,
    name: internal,
    currency: internal,
    basis: internal,
    rate: internal,
    amount_minor: internal,
    measured: internal,
    counts_gift_aid: internal,
    every: internal,
    from_capital: internal,
    to_fund_id: internal,
    archived_at: internal,
    ...changed,
  },
  'funds.fund_charge': {
    ...key,
    fund_id: internal,
    rule_id: internal,
    currency: internal,
    starts_on: internal,
    ends_on: internal,
    ...changed,
  },
  'funds.entry': {
    ...key,
    fund_id: internal,
    kind: internal,
    moved_on: internal,
    amount_minor: internal,
    currency: internal,
    on_capital: internal,
    note: internal,
    to_fund_id: internal,
    fund_charge_id: internal,
    covers_from: internal,
    covers_to: internal,
    base_minor: internal,
    worked_minor: internal,
    created_at: internal,
    created_by: internal,
    removed_at: internal,
    removed_by: internal,
  },
  'funds.figure_left_out': {
    ...key,
    figure_id: internal,
    entry_id: internal,
  },
  'funds.donor_view': {
    ...key,
    fund_id: internal,
    donor_party_id: internal,
    source_module: internal,
    source_kind: internal,
    source_id: internal,
    answer: internal,
    given_on: internal,
    note: personal,
    created_at: internal,
    created_by: internal,
    removed_at: internal,
    removed_by: internal,
  },
} as const satisfies ClassificationRegistry;

const plans = {
  kind: 'none',
  reason: "The organisation's plans for its own money, which name no party.",
} as const;

export const fundsSubjects: SubjectPathRegistry = {
  'funds.settings': plans,
  'funds.period': plans,
  'funds.fund': { kind: 'party', column: 'donor_party_id' },
  'funds.fund_programme': plans,
  'funds.budget': plans,
  'funds.accounts_figure': plans,
  'funds.allocation': {
    kind: 'none',
    reason: 'Which fund pays for an award, by the id of the award, which the grant tool holds.',
  },
  'funds.budget_move': plans,
  'funds.fund_task': plans,
  'funds.charge_rule': plans,
  'funds.fund_charge': plans,
  'funds.entry': {
    kind: 'none',
    reason: 'What a fund was charged, and what its investments did, which name no party.',
  },
  'funds.figure_left_out': plans,
  'funds.donor_view': { kind: 'party', column: 'donor_party_id' },
};

/** Reporting how each fund was spent is a charity's duty. Each basis is a proposal for the solicitor. */
const record = (
  dataSubjects: ProcessingEntry['dataSubjects'] = [],
  dataCategories: ProcessingEntry['dataCategories'] = [],
): ProcessingEntry => ({
  purpose: 'fund_accounting',
  legalBasis: 'legal_obligation',
  processors: ['hosting', 'backup'],
  dataSubjects,
  dataCategories,
});

export const fundsProcessing: ProcessingRegistry<typeof funds> = {
  'funds.settings': record(),
  'funds.period': record(),
  'funds.fund': record(['donor'], ['financial']),
  'funds.fund_programme': record(),
  'funds.budget': record(),
  'funds.accounts_figure': record(),
  'funds.allocation': record(),
  'funds.budget_move': record(),
  'funds.fund_task': record(),
  'funds.charge_rule': record(),
  'funds.fund_charge': record(),
  'funds.entry': record(),
  'funds.figure_left_out': record(),
  'funds.donor_view': record(['donor'], ['financial', 'other']),
};
