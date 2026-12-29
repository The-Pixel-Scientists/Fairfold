// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the funds schema (migration 0409, ADR 0016, ADR
// 0072). funds holds the organisation's plans for its money: its funds, the
// periods and budgets, which fund each award draws on, and moves between
// budgets. It holds no money and no payment. Every column is internal: ids,
// codes, amounts and dates, and the organisation's own words for a fund,
// which the screens ask to be kept free of people's names.
//
// A fund names its donor in donor_party_id, so subject access finds it and
// a merge moves it. An erasure leaves the fund as it is: what the money may
// be spent on still binds the charity, and the party it names no longer
// names anyone. An award's funds are about the organisation's money, and
// reach the award by its id alone.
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
};

/** Reporting how each fund was spent is a charity's duty. Each basis is a proposal for the solicitor. */
const record = (donor = false): ProcessingEntry => ({
  purpose: 'fund_accounting',
  legalBasis: 'legal_obligation',
  processors: ['hosting', 'backup'],
  dataSubjects: donor ? ['donor'] : [],
  dataCategories: donor ? ['financial'] : [],
});

export const fundsProcessing: ProcessingRegistry<typeof funds> = {
  'funds.settings': record(),
  'funds.period': record(),
  'funds.fund': record(true),
  'funds.fund_programme': record(),
  'funds.budget': record(),
  'funds.accounts_figure': record(),
  'funds.allocation': record(),
  'funds.budget_move': record(),
  'funds.fund_task': record(),
};
