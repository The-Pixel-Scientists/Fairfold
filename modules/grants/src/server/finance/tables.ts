// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables the budget and payment handlers use (migrations 0132 and 0146,
// the decision of migration 0013 and the application's organisation). Inserts take `tenant_id` from
// `app.current_tenant_id()`, never from a value. Dates are read cast to
// text, `YYYY-MM-DD`.

import type { Outcome, PaymentBasis } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

/** A bigint column: pg reads it as text. */
type Int8 = {
  readonly __select__: string;
  readonly __insert__: number;
  readonly __update__: number;
};

type NullableInt8 = {
  readonly __select__: string | null;
  readonly __insert__: number | null;
  readonly __update__: number | null;
};

type FinanceTables = {
  'grants.history_payment': { application_id: string; amount_minor: string; currency: string };
  'grants.budget_line': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    category: string;
    year: number;
    quarter: number | null;
    planned_minor: Int8;
    contracted_minor: NullableInt8;
    actual_minor: NullableInt8;
    position: number;
    created_by: string;
    updated_at: Generated<Date>;
  };
  'grants.application_country': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    role: 'work' | 'benefit';
    country_code: string;
    position: number;
    created_by: string;
  };
  'grants.payment': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    due_on: string;
    amount_minor: Int8;
    basis: PaymentBasis;
    condition: string;
    paid_on: string | null;
    position: number;
    created_by: string;
    requested_at: Date | null;
    requested_by: string | null;
    updated_at: Generated<Date>;
  };
  'grants.application': {
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    created_at: Date;
  };
  'grants.decision': {
    application_id: string;
    outcome: Outcome;
    amount_minor: NullableInt8;
  };
  'grants.closeout': { id: string; application_id: string };
};

export const financeDb = (tx: Tx) => tx.$extendTables<FinanceTables>();

/** A bigint as pg reads it, or null. */
export const minor = (value: string | null): number | null =>
  value === null ? null : Number(value);
