// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables a grant's dates and first terms use (migration 0490), and what
// they read of its agreement, payments, budget, fellowship and reports.
// Inserts take `tenant_id` from `app.current_tenant_id()`, never from a
// value. Dates are read cast to text, `YYYY-MM-DD`.

import type { AgreementState, OriginalReason } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

/** A jsonb column, written as its JSON text. */
type Json<T> = {
  readonly __select__: T | null;
  readonly __insert__: string | null;
  readonly __update__: string | null;
};

/** One payment as it was first agreed. Its id outlives the payment. */
export interface OriginalPayment {
  readonly id: string;
  readonly dueOn: string;
  readonly amountMinor: number;
}

/** One budget line as it was first agreed: what was contracted, or planned where nothing was. */
export interface OriginalBudgetLine {
  readonly category: string;
  readonly year: number;
  readonly quarter: number | null;
  readonly amountMinor: number;
}

type TermsTables = {
  'grants.grant_dates': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    starts_on: string | null;
    ends_on: string | null;
    started_on: string | null;
    ended_on: string | null;
    created_by: string;
    updated_by: string;
    updated_at: Generated<Date>;
  };
  'grants.original_terms': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    because: OriginalReason;
    fixed_at: Date;
    starts_on: string | null;
    ends_on: string | null;
    dates_entered_by: string | null;
    payments: Json<OriginalPayment[]>;
    budget: Json<OriginalBudgetLine[]>;
  };
  'grants.report_date_change': {
    id: Generated<string>;
    tenant_id: string;
    report_id: string;
    due_before: string;
    due_after: string;
    reason: string;
    created_at: Generated<Date>;
    created_by: string;
  };
  'grants.progress_report': {
    id: string;
    application_id: string;
    title: string;
    due_on: string;
    submitted_at: Date | null;
    created_at: Date;
  };
  'grants.agreement': { application_id: string; state: AgreementState; accepted_at: Date | null };
  'grants.decision': { application_id: string; recorded_at: Date; released_at: Date | null };
  'grants.variation': {
    application_id: string;
    kind: string;
    status: string;
    settled_at: Date | null;
  };
  'grants.closeout': { application_id: string };
  'grants.payment': {
    id: string;
    application_id: string;
    due_on: string;
    amount_minor: string;
    paid_on: string | null;
    requested_at: Date | null;
    position: number;
  };
  'grants.history_payment': { application_id: string };
  'grants.budget_line': {
    application_id: string;
    category: string;
    year: number;
    quarter: number | null;
    planned_minor: string;
    contracted_minor: string | null;
    position: number;
    created_at: Date;
  };
  'grants.fellowship': {
    application_id: string;
    starts_on: string;
    first_ends_on: string;
    ends_on: string;
  };
  'app.tenant': { timezone: string };
};

export const termsDb = (tx: Tx) => tx.$extendTables<TermsTables>();
