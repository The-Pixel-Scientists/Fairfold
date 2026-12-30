// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables ratings use (migration 0544) and the records they are worked
// out from, with the columns read. Dates are read cast to text,
// `YYYY-MM-DD`. Inserts take `tenant_id` from `app.current_tenant_id()`.

import type { Rating } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

/** A jsonb column, written as its JSON text and checked by a schema when read. */
type Json = {
  readonly __select__: unknown;
  readonly __insert__: string;
  readonly __update__: string;
};

type RatingTables = {
  'grants.rating_setting': {
    id: Generated<string>;
    tenant_id: string;
    checks: Json;
    measures: Json;
    updated_at: Generated<Date>;
    updated_by: string;
  };
  'grants.rating_by_hand': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    rating: Rating;
    explanation: string;
    until_on: string;
    created_at: Generated<Date>;
    created_by: string;
    ended_at: Generated<Date | null>;
    ended_by: Generated<string | null>;
  };
  'grants.application': {
    id: string;
    tenant_id: string;
    round_id: string;
    applicant_person_id: string;
  };
  'grants.round': { id: string; programme_id: string };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    released_at: Date | null;
  };
  'grants.agreement': { application_id: string; state: string; accepted_at: Date | null };
  'grants.closeout': { application_id: string; closed_at: Date };
  'grants.grant_dates': {
    application_id: string;
    starts_on: string | null;
    ends_on: string | null;
  };
  'grants.fellowship': { application_id: string; starts_on: string; ends_on: string };
  'grants.progress_report': {
    application_id: string;
    title: string;
    due_on: string;
    state: string;
    submitted_at: Date | null;
    first_submitted_at: Date | null;
    reviewed_at: Date | null;
  };
  'grants.payment': {
    id: string;
    application_id: string;
    due_on: string;
    paid_on: string | null;
    requested_at: Date | null;
  };
  'grants.award_condition': {
    application_id: string;
    payment_id: string | null;
    decided_at: Date | null;
  };
  'grants.budget_line': {
    application_id: string;
    year: number;
    quarter: number | null;
    planned_minor: string;
    contracted_minor: string | null;
  };
  'grants.spend_report': {
    application_id: string;
    period_end: string;
    actual_minor: string;
    created_at: Date;
  };
  'grants.risk': { id: string; application_id: string };
  'grants.risk_review': {
    id: string;
    risk_id: string;
    likelihood: number;
    impact: number;
    status: string;
    created_at: Date;
  };
  'app.tenant': { id: string; timezone: string };
};

export const ratingDb = (tx: Tx) => tx.$extendTables<RatingTables>();
