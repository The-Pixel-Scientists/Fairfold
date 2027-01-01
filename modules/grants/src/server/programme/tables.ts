// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programme set-up tables as this module queries them (migration 0009).
// Replace this with the generated types in packages/db/src/generated/grants.ts
// once the db package exports them. Inserts take `tenant_id` from
// `app.current_tenant_id()`, the transaction's own tenant, never from a value.

import type { Transaction } from '@pixel-scientists/db';
import type { ProgrammeKind } from '@pixel-scientists/domain/platform';

import type {
  AssignmentStatus,
  BudgetRequest,
  CountriesRequest,
  LatePolicy,
  Outcome,
  ProgrammeStatus,
  ReviewKind,
} from '../../contracts/index.ts';

/** The caller's request transaction, which already has its tenant set. */
export type Tx = Transaction<unknown>;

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

/** The database sets it on every write, so nothing here gives it. */
type OnWrite = {
  readonly __select__: Date;
  readonly __insert__: never;
  readonly __update__: never;
};

type Actors = {
  created_by: string | null;
  updated_by: string | null;
  updated_at: OnWrite;
};

type GrantsTables = {
  'grants.programme': Actors & {
    id: Generated<string>;
    tenant_id: string;
    title: string;
    summary: string;
    description: string;
    status: ProgrammeStatus;
    kind: Generated<ProgrammeKind>;
  };
  'grants.round': Actors & {
    id: Generated<string>;
    tenant_id: string;
    programme_id: string;
    title: string;
    opens_at: Date;
    closes_at: Date;
    timezone: string;
    budget_minor: Int8;
    award_min_minor: Int8;
    award_max_minor: Int8;
    currency: Generated<string>;
    late_policy: LatePolicy;
    /** Migration 0133: the progress report ladder's days, 14 and 28 unless set. */
    report_due_soon_days: Generated<number>;
    report_escalate_after_days: Generated<number>;
    /** Migration 0192: whether applicants give a project budget; `none` unless set. */
    budget_request: Generated<BudgetRequest>;
    /** Migration 0197: whether applicants give their countries; `none` unless set. */
    countries_request: Generated<CountriesRequest>;
    /** Migration 0121: one of the round's published versions, set by the monitoring routes only. */
    monitoring_form_version_id: Generated<string | null>;
  };
  'grants.stage': Actors & {
    id: Generated<string>;
    tenant_id: string;
    round_id: string;
    name: string;
    position: number;
    review_kind: Generated<ReviewKind>;
    /** A date, `YYYY-MM-DD`; read it cast to text. */
    reviews_due_on: string | null;
    /** Migration 0548: scores adjusted for reviewers who mark high or low; false unless set. */
    adjust_scores: Generated<boolean>;
  };
  'grants.rubric_criterion': Actors & {
    id: Generated<string>;
    tenant_id: string;
    stage_id: string;
    label: string;
    guidance: string;
    weight: number;
    scale_min: number;
    scale_max: number;
    /** Migration 0547: what each score means, from the lowest up; none unless given. */
    score_words: Generated<string[]>;
    position: number;
  };
  'grants.assignment': { id: string; stage_id: string; status: AssignmentStatus };
  'grants.score': { id: string; assignment_id: string };
  'grants.review_question': Actors & {
    id: Generated<string>;
    tenant_id: string;
    stage_id: string;
    label: string;
    guidance: string;
    required: boolean;
    position: number;
  };
  'grants.review_kind': Actors & {
    tenant_id: string;
    key: string;
    name: string;
  };
  'grants.email_template_version': {
    id: Generated<string>;
    tenant_id: string;
    programme_id: string;
    outcome: Outcome;
    version: number;
    subject: string;
    body: string;
    created_by: string | null;
    created_at: Generated<Date>;
  };
};

/** The transaction typed to the grants tables. */
export function grantsDb(tx: Tx) {
  return tx.$extendTables<GrantsTables>();
}

export type GrantsDb = ReturnType<typeof grantsDb>;

const FOREIGN_KEY_VIOLATION = '23503';

/** Whether a statement failed because something still refers to the row it removed. */
export function isInUse(error: unknown): boolean {
  return (error as { code?: unknown }).code === FOREIGN_KEY_VIOLATION;
}
