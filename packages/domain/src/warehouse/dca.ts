// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Activities module's own warehouse tables (ADR 0016, ADR 0074): the
// charity's own projects, what they cost, who works on them, what they buy
// and the quotes for it, the contracts under them and the help given to
// grantees. Amounts are in the project's currency. A payment asked for
// through Payments is in `finance_payment` too, joined by its `source_id`.
// Notes, reasons and what a purchase is needed for never go.

import { column, nullable, type WarehouseTable } from './model.ts';

export const dcaTables = {
  dca_project: {
    module: 'dca',
    rows: 'Each project of its own the organisation has, closed ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.project.id'),
      reference: column('text', 'dca.project.reference'),
      name: column('text', 'dca.project.name'),
      // The organisation's own words for the kind, the stage and the charitable activity.
      project_kind: column('text', 'dca.project.kind_key', 'dca.settings.words'),
      stage: column('text', 'dca.project.stage_key', 'dca.settings.words'),
      // before, during or after.
      phase: column('text', 'dca.project.stage_key', 'dca.settings.words'),
      activity: nullable('text', 'dca.project.activity_key', 'dca.settings.words'),
      starts_on: nullable('date', 'dca.project.starts_on'),
      ends_on: nullable('date', 'dca.project.ends_on'),
      currency: column('text', 'dca.project.currency'),
      closed_at: nullable('timestamptz', 'dca.project.closed_at'),
      created_at: column('timestamptz', 'dca.project.created_at'),
    },
  },
  dca_milestone: {
    module: 'dca',
    rows: 'Each milestone of a project.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.milestone.id'),
      project_id: column('uuid', 'dca.milestone.project_id'),
      name: column('text', 'dca.milestone.name'),
      due_on: column('date', 'dca.milestone.due_on'),
      done_on: nullable('date', 'dca.milestone.done_on'),
    },
  },
  dca_partner: {
    module: 'dca',
    rows: 'Each organisation or person outside the staff on a project, once for each role.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.partner.id'),
      project_id: column('uuid', 'dca.partner.project_id'),
      party_id: column('uuid', 'dca.partner.party_id'),
      partner_role: column('text', 'dca.partner.role_key', 'dca.settings.words'),
      from_on: nullable('date', 'dca.partner.from_on'),
      to_on: nullable('date', 'dca.partner.to_on'),
    },
  },
  dca_budget_line: {
    module: 'dca',
    rows: "Each line of a project's budget.",
    key: 'id',
    columns: {
      id: column('uuid', 'dca.budget_line.id'),
      project_id: column('uuid', 'dca.budget_line.project_id'),
      category: column('text', 'dca.budget_line.category_key', 'dca.settings.words'),
      support_cost: column('boolean', 'dca.budget_line.category_key', 'dca.settings.words'),
      amount_minor: column('bigint', 'dca.budget_line.amount_minor'),
    },
  },
  dca_cost: {
    module: 'dca',
    rows: 'Each cost recorded on a project, leaving out any taken out since. What is paid under a contract is in dca_contract_payment.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.cost.id'),
      project_id: column('uuid', 'dca.cost.project_id'),
      category: column('text', 'dca.cost.category_key', 'dca.settings.words'),
      support_cost: column('boolean', 'dca.cost.category_key', 'dca.settings.words'),
      spent_on: column('date', 'dca.cost.spent_on'),
      amount_minor: column('bigint', 'dca.cost.amount_minor'),
    },
  },
  dca_purchase: {
    module: 'dca',
    rows: 'Each thing a project needs to buy, cancelled ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.purchase.id'),
      project_id: column('uuid', 'dca.purchase.project_id'),
      title: column('text', 'dca.purchase.title'),
      category: column('text', 'dca.purchase.category_key', 'dca.settings.words'),
      // open, waiting (for approval), approved, contracted or cancelled.
      state: column(
        'text',
        'dca.purchase.cancelled_at',
        'dca.contract.purchase_id',
        'dca.purchase_approval.status',
      ),
      estimate_minor: column('bigint', 'dca.purchase.estimate_minor'),
      needed_by: nullable('date', 'dca.purchase.needed_by'),
      // When its supplier was approved.
      approved_at: nullable(
        'timestamptz',
        'dca.purchase_approval.settled_at',
        'dca.purchase_approval.status',
      ),
      cancelled_at: nullable('timestamptz', 'dca.purchase.cancelled_at'),
      created_at: column('timestamptz', 'dca.purchase.created_at'),
    },
  },
  dca_quote: {
    module: 'dca',
    rows: 'Each quote recorded for a purchase.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.quote.id'),
      purchase_id: column('uuid', 'dca.quote.purchase_id'),
      supplier_party_id: column('uuid', 'dca.quote.supplier_party_id'),
      amount_minor: column('bigint', 'dca.quote.amount_minor'),
      received_on: column('date', 'dca.quote.received_on'),
      valid_until: nullable('date', 'dca.quote.valid_until'),
      // Whether this is the quote that was approved.
      approved: column('boolean', 'dca.purchase_approval.quote_id', 'dca.purchase_approval.status'),
    },
  },
  dca_contract: {
    module: 'dca',
    rows: 'Each contract with a supplier, ended ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.contract.id'),
      project_id: column('uuid', 'dca.contract.project_id'),
      // Empty for a contract that did not come from a purchase.
      purchase_id: nullable('uuid', 'dca.contract.purchase_id'),
      supplier_party_id: column('uuid', 'dca.contract.supplier_party_id'),
      reference: column('text', 'dca.contract.reference'),
      title: column('text', 'dca.contract.title'),
      category: column('text', 'dca.contract.category_key', 'dca.settings.words'),
      value_minor: column('bigint', 'dca.contract.value_minor'),
      currency: column('text', 'dca.contract.currency'),
      signed_on: nullable('date', 'dca.contract.signed_on'),
      starts_on: column('date', 'dca.contract.starts_on'),
      ends_on: nullable('date', 'dca.contract.ends_on'),
      ended_on: nullable('date', 'dca.contract.ended_on'),
    },
  },
  dca_contract_payment: {
    module: 'dca',
    rows: 'Each payment planned or made under a contract.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.contract_payment.id'),
      contract_id: column('uuid', 'dca.contract_payment.contract_id'),
      due_on: column('date', 'dca.contract_payment.due_on'),
      amount_minor: column('bigint', 'dca.contract_payment.amount_minor'),
      // planned, asked (Payments has it, and says whether it was paid) or paid.
      status: column('text', 'dca.contract_payment.status'),
      paid_on: nullable('date', 'dca.contract_payment.paid_on'),
    },
  },
  dca_support: {
    module: 'dca',
    rows: 'Each time help was given to a grantee beside its money.',
    key: 'id',
    columns: {
      id: column('uuid', 'dca.support.id'),
      grantee_party_id: column('uuid', 'dca.support.grantee_party_id'),
      grant_id: nullable('uuid', 'dca.support.grant_id'),
      project_id: nullable('uuid', 'dca.support.project_id'),
      support_kind: column('text', 'dca.support.kind_key', 'dca.settings.words'),
      given_on: column('date', 'dca.support.given_on'),
      minutes: nullable('integer', 'dca.support.minutes'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
