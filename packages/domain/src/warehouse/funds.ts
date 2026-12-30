// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Fund Accounting module's own warehouse tables (ADR 0016, ADR 0072):
// periods, funds, budgets, what draws on each fund and the moves between
// budgets. A budget is the amount set, before approved moves. What was
// spent is the payments' own, joined by `source_id` to `grants_payment` or
// `finance_payment`. Who gave a fund and what they asked for never go.

import { column, nullable, type WarehouseTable } from './model.ts';

export const fundsTables = {
  funds_period: {
    module: 'funds',
    rows: 'Each budget period, closed ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'funds.period.id'),
      name: column('text', 'funds.period.name'),
      starts_on: column('date', 'funds.period.starts_on'),
      ends_on: column('date', 'funds.period.ends_on'),
      closed_at: nullable('timestamptz', 'funds.period.closed_at'),
    },
  },
  funds_fund: {
    module: 'funds',
    rows: 'Each fund, closed ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'funds.fund.id'),
      name: column('text', 'funds.fund.name'),
      code: nullable('text', 'funds.fund.code'),
      // The organisation's own word for the kind of fund.
      fund_type: column('text', 'funds.fund.type_key', 'funds.settings.types'),
      // unrestricted, designated, restricted or endowment.
      treatment: column('text', 'funds.fund.type_key', 'funds.settings.types'),
      currency: column('text', 'funds.fund.currency'),
      spend_from: nullable('date', 'funds.fund.spend_from'),
      spend_by: nullable('date', 'funds.fund.spend_by'),
      closed_at: nullable('timestamptz', 'funds.fund.closed_at'),
      created_at: column('timestamptz', 'funds.fund.created_at'),
    },
  },
  funds_budget: {
    module: 'funds',
    rows: 'Each budget set for a fund in a period, before approved moves.',
    key: 'id',
    columns: {
      id: column('uuid', 'funds.budget.id'),
      fund_id: column('uuid', 'funds.budget.fund_id'),
      period_id: column('uuid', 'funds.budget.period_id'),
      amount_minor: column('bigint', 'funds.budget.amount_minor'),
      currency: column('text', 'funds.budget.currency'),
    },
  },
  funds_accounts_figure: {
    module: 'funds',
    rows: 'What the accounts said was in a fund at the end of a day, as a member copied it.',
    key: 'id',
    columns: {
      id: column('uuid', 'funds.accounts_figure.id'),
      fund_id: column('uuid', 'funds.accounts_figure.fund_id'),
      as_at: column('date', 'funds.accounts_figure.as_at'),
      amount_minor: column('bigint', 'funds.accounts_figure.amount_minor'),
      // The fund was overspent by the amount.
      overdrawn: column('boolean', 'funds.accounts_figure.overdrawn'),
      // Promised and not yet paid, that the accounts had already taken off.
      promised_minor: column('bigint', 'funds.accounts_figure.promised_minor'),
      currency: column('text', 'funds.accounts_figure.currency'),
      created_at: column('timestamptz', 'funds.accounts_figure.created_at'),
    },
  },
  funds_allocation: {
    module: 'funds',
    rows: "Each fund's part of an award, or of a payment with funds of its own.",
    key: 'id',
    columns: {
      id: column('uuid', 'funds.allocation.id'),
      fund_id: column('uuid', 'funds.allocation.fund_id'),
      // The module and record that draw on it: grants and an award's or instalment's id.
      used_by: column('text', 'funds.allocation.source_module'),
      source_kind: column('text', 'funds.allocation.source_kind'),
      source_id: column('uuid', 'funds.allocation.source_id'),
      amount_minor: column('bigint', 'funds.allocation.amount_minor'),
      currency: column('text', 'funds.allocation.currency'),
      created_at: column('timestamptz', 'funds.allocation.created_at'),
    },
  },
  funds_budget_move: {
    module: 'funds',
    rows: 'Each move between budgets asked for. Only an applied one changed a budget.',
    key: 'id',
    columns: {
      id: column('uuid', 'funds.budget_move.id'),
      from_fund_id: column('uuid', 'funds.budget_move.from_fund_id'),
      from_period_id: column('uuid', 'funds.budget_move.from_period_id'),
      to_fund_id: column('uuid', 'funds.budget_move.to_fund_id'),
      to_period_id: column('uuid', 'funds.budget_move.to_period_id'),
      amount_minor: column('bigint', 'funds.budget_move.amount_minor'),
      currency: column('text', 'funds.budget_move.currency'),
      // requested, applied, rejected or withdrawn.
      status: column('text', 'funds.budget_move.status'),
      created_at: column('timestamptz', 'funds.budget_move.created_at'),
      settled_at: nullable('timestamptz', 'funds.budget_move.settled_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
