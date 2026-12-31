// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tables an award's agreement, conditions, variations and closeout use
// (migrations 0215 and 0540), and what they read of the decision, the schedule and
// progress reports. Inserts take `tenant_id` from `app.current_tenant_id()`,
// never from a value.

import type {
  AgreementState,
  ConditionState,
  Outcome,
  Payment,
  PaymentBasis,
  ReportState,
  SpendReportLine,
  VariationKind,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import type { Agreed } from './signatures.ts';
import { withdrawnOffers } from './status.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

/** A column that may be null, which an insert may leave out. */
type Nullable<T> = {
  readonly __select__: T | null;
  readonly __insert__: T | null | undefined;
  readonly __update__: T | null;
};

/** A bigint column: pg reads it as text. */
type Int8 = {
  readonly __select__: string;
  readonly __insert__: number;
  readonly __update__: number;
};

/** A jsonb column, written as its JSON text. */
type Json<T> = {
  readonly __select__: T;
  readonly __insert__: string;
  readonly __update__: string;
};

/** One instalment as a variation stores it, as the payments route takes one. */
export interface StoredPayment {
  readonly id?: string;
  readonly dueOn: string;
  readonly amountMinor: number;
  readonly basis: PaymentBasis;
  readonly condition: string;
  readonly paidOn: string | null;
}

type AwardTables = {
  'grants.agreement': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    terms: string;
    state: Generated<AgreementState>;
    offered_at: Date | null;
    offered_by: string | null;
    accepted_at: Date | null;
    signatures_needed: Generated<number>;
    offer: Generated<number>;
    /** What it said when it was accepted. */
    agreed: Generated<Agreed | null>;
    created_by: string;
    updated_by: string;
  };
  /** What each offer of an agreement said; the database writes it. */
  'grants.agreement_offer': {
    agreement_id: string;
    offer: number;
    terms: string;
    signatures_needed: number;
    offered_at: Date;
  };
  'grants.agreement_signature': {
    id: Generated<string>;
    tenant_id: string;
    agreement_id: string;
    offer: Generated<number>;
    person_id: string;
    signer_name: Generated<string>;
    role: string;
    agreed_sha256: Generated<Buffer>;
    signed_at: Generated<Date>;
  };
  'grants.agreement_setting': {
    id: Generated<string>;
    tenant_id: string;
    signatures_needed: number;
    updated_at: Generated<Date>;
    updated_by: string;
  };
  'grants.application': {
    id: string;
    round_id: string;
    status: string;
    applicant_person_id: string;
    organisation_id: string | null;
  };
  'grants.application_colleague': {
    application_id: string;
    person_id: string | null;
    email: string | null;
    may_submit: boolean;
    ending: string | null;
  };
  'grants.award_condition': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    title: string;
    payment_id: string | null;
    report_id: string | null;
    state: Generated<ConditionState>;
    decided_at: Date | null;
    decided_by: string | null;
    position: number;
    created_by: string;
  };
  'grants.variation': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    reason: string;
    award_before_minor: Int8;
    award_after_minor: Int8;
    payments: Json<StoredPayment[]>;
    kind: Generated<VariationKind>;
    starts_before: Nullable<string>;
    starts_after: Nullable<string>;
    ends_before: Nullable<string>;
    ends_after: Nullable<string>;
    status: Generated<'requested' | 'applied' | 'cancelled'>;
    approval_request_id: string;
    settled_at: Date | null;
    settled_by: string | null;
    created_at: Generated<Date>;
    created_by: string;
  };
  'grants.repayment': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    amount_minor: Int8;
    received_on: string;
    reference: string | null;
    note: string;
    status: Generated<'recorded' | 'voided'>;
    voided_at: Date | null;
    voided_by: string | null;
    created_at: Generated<Date>;
    created_by: string;
  };
  'grants.finance_reference': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    reference: string;
    updated_by: string;
  };
  'grants.closeout': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    award_minor: Int8;
    paid_minor: Int8;
    released_minor: Int8;
    underspend_minor: Int8;
    note: string;
    closed_at: Generated<Date>;
    closed_by: string;
  };
  'grants.spend_report': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    period_end: string;
    actual_minor: Int8;
    committed_minor: Int8;
    lines: Json<SpendReportLine[]>;
    reported_by: string;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  'grants.decision': {
    application_id: string;
    outcome: Outcome;
    amount_minor: string | null;
    released_at: Date | null;
  };
  'grants.payment': {
    id: string;
    application_id: string;
    due_on: string;
    amount_minor: string;
    paid_on: string | null;
    requested_at: Date | null;
    position: number;
  };
  'grants.progress_report': {
    id: string;
    application_id: string;
    title: string;
    due_on: string;
    state: ReportState;
    created_at: Date;
  };
  'grants.budget_line': {
    id: string;
    application_id: string;
    year: number;
    quarter: number | null;
    planned_minor: string;
    contracted_minor: string | null;
    actual_minor: string | null;
  };
  'grants.round': { id: string; programme_id: string; title: string };
  'grants.programme': { id: string; title: string };
  'app.membership': { id: string; user_id: string | null; status: string };
  'app.approval_request': {
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
    requested_by: string;
    required_approvals: number;
  };
  'app.approval_decision': {
    request_id: string;
    decided_by: string;
    outcome: 'approve' | 'reject';
  };
};

export const awardDb = (tx: Tx) => tx.$extendTables<AwardTables>();

/**
 * The award an application holds now, and the decision's own amount; both
 * null with no award. One withdrawn before its award was released has none:
 * the decision stays in its history and makes no grant (#1162).
 */
export async function currentAward(
  tx: Tx,
  applicationId: string,
): Promise<{ awardMinor: number | null; decidedMinor: number | null; released: boolean }> {
  const db = awardDb(tx);
  const decision = await db
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .select(['d.outcome', 'd.amount_minor', 'd.released_at'])
    .where('d.application_id', '=', applicationId)
    .where('a.status', '<>', 'withdrawn')
    .executeTakeFirst();
  if (decision?.outcome !== 'accepted' || decision.amount_minor === null) {
    return { awardMinor: null, decidedMinor: null, released: false };
  }
  const decidedMinor = Number(decision.amount_minor);
  const varied = await db
    .selectFrom('grants.variation')
    .select('award_after_minor')
    .where('application_id', '=', applicationId)
    .where('status', '=', 'applied')
    .orderBy('settled_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return {
    awardMinor: varied === undefined ? decidedMinor : Number(varied.award_after_minor),
    decidedMinor,
    released: decision.released_at !== null,
  };
}

/** Whether the award has been closed. */
export async function isClosed(tx: Tx, applicationId: string): Promise<boolean> {
  const row = await awardDb(tx)
    .selectFrom('grants.closeout')
    .select('id')
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  return row !== undefined;
}

/** The agreement's state, or null where the award has none. */
export async function agreementState(
  tx: Tx,
  applicationId: string,
): Promise<AgreementState | null> {
  const row = await awardDb(tx)
    .selectFrom('grants.agreement')
    .select('state')
    .where('application_id', '=', applicationId)
    .executeTakeFirst();
  return row?.state ?? null;
}

/**
 * Why an instalment cannot be sent to be paid, or null: an offer taken back
 * (#1129), a decision the applicant has not been told of, an agreement not accepted, or a condition
 * still open on it or on the whole award.
 */
export async function paymentHold(
  tx: Tx,
  applicationId: string,
  paymentId: string,
): Promise<Payment['held']> {
  if ((await withdrawnOffers(tx, [applicationId])).size > 0) return 'withdrawn';
  if (!(await currentAward(tx, applicationId)).released) return 'release';
  const state = await agreementState(tx, applicationId);
  if (state !== null && state !== 'accepted') return 'agreement';
  const open = await awardDb(tx)
    .selectFrom('grants.award_condition')
    .select('id')
    .where('application_id', '=', applicationId)
    .where('state', '=', 'open')
    .where((eb) => eb.or([eb('payment_id', '=', paymentId), eb('payment_id', 'is', null)]))
    .executeTakeFirst();
  return open === undefined ? null : 'conditions';
}

/** The open conditions of an award: whether one holds every instalment, and the instalments the rest hold. */
export async function openConditions(
  tx: Tx,
  applicationId: string,
): Promise<{ whole: boolean; payments: ReadonlySet<string> }> {
  const rows = await awardDb(tx)
    .selectFrom('grants.award_condition')
    .select('payment_id')
    .where('application_id', '=', applicationId)
    .where('state', '=', 'open')
    .execute();
  return {
    whole: rows.some((row) => row.payment_id === null),
    payments: new Set(rows.flatMap((row) => (row.payment_id === null ? [] : [row.payment_id]))),
  };
}

/** The instalments of an award that hold a condition. */
export async function paymentsWithConditions(
  tx: Tx,
  applicationId: string,
): Promise<ReadonlySet<string>> {
  const rows = await awardDb(tx)
    .selectFrom('grants.award_condition')
    .select('payment_id')
    .where('application_id', '=', applicationId)
    .where('payment_id', 'is not', null)
    .execute();
  return new Set(rows.flatMap((row) => (row.payment_id === null ? [] : [row.payment_id])));
}
